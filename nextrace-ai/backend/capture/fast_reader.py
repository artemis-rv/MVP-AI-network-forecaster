"""
NEXTRACE AI — fast header-only capture reader.

Reads classic pcap (either byte order, micro- or nanosecond), pcapng, gzip-compressed captures and
.zip archives that contain one capture. Archives are streamed member-by-member: nothing is
extracted to disk, so a capture that carries malware payloads (e.g. a recorded incident) is only
ever read as bytes and never written out as files.

Only Ethernet/IPv4/IPv6 + TCP/UDP/ICMP headers are decoded. A short slice of the application
payload is kept (as hex) for signature matching; encrypted service ports keep none.

Records match the shape produced by backend.historical.parser, plus `payload_len`.
"""
from __future__ import annotations

import gzip
import socket
import struct
import zipfile
from typing import IO, Any, Iterator

CAPTURE_EXTENSIONS = (".pcap", ".pcapng", ".cap", ".dmp")
PAYLOAD_KEEP_BYTES = 96
# Ports whose payload is encrypted — keeping bytes would only cost memory.
_ENCRYPTED_PORTS = {443, 3389, 993, 995, 465, 636, 8443, 22}
_PROTO = {1: "ICMP", 2: "IGMP", 6: "TCP", 17: "UDP", 47: "GRE", 50: "ESP", 58: "ICMPv6", 132: "SCTP"}
_TCP_FLAG_LETTERS = "FSRPAUEC"   # same order as Scapy's str(FlagValue)

_PCAP_MAGICS = {
    b"\xd4\xc3\xb2\xa1": ("<", 1e6), b"\xa1\xb2\xc3\xd4": (">", 1e6),
    b"\x4d\x3c\xb2\xa1": ("<", 1e9), b"\xa1\xb2\x3c\x4d": (">", 1e9),
}
_PCAPNG_SHB = b"\x0a\x0d\x0d\x0a"


class CaptureFormatError(ValueError):
    pass


# ── Opening ────────────────────────────────────────────────────────────────────

def _open_stream(path: str) -> IO[bytes]:
    """Return a readable binary stream of the capture inside `path` (plain, .gz or .zip)."""
    with open(path, "rb") as fh:
        head = fh.read(4)
    if head.startswith(b"PK\x03\x04"):
        zf = zipfile.ZipFile(path)
        members = [i for i in zf.infolist()
                   if not i.is_dir() and i.filename.lower().endswith(CAPTURE_EXTENSIONS + (".gz",))]
        if not members:
            zf.close()
            raise CaptureFormatError("The zip archive does not contain a .pcap / .pcapng file.")
        if any(i.flag_bits & 0x1 for i in members):
            zf.close()
            raise CaptureFormatError("Password-protected archives are not supported.")
        member = max(members, key=lambda i: i.file_size)
        stream = zf.open(member)
        return gzip.GzipFile(fileobj=stream) if member.filename.lower().endswith(".gz") else stream
    if head.startswith(b"\x1f\x8b"):
        return gzip.open(path, "rb")
    return open(path, "rb")


def is_archive(path: str) -> bool:
    with open(path, "rb") as fh:
        return fh.read(4).startswith(b"PK\x03\x04")


# ── Frame iteration (timestamp, link_type, frame bytes, original length) ─────────

def _iter_pcap(f: IO[bytes], magic: bytes) -> Iterator[tuple[float, int, bytes, int]]:
    endian, res = _PCAP_MAGICS[magic]
    rest = f.read(20)
    link = struct.unpack(endian + "I", rest[16:20])[0] & 0xFFFF
    hdr = struct.Struct(endian + "IIII")
    while True:
        h = f.read(16)
        if len(h) < 16:
            return
        sec, frac, incl, orig = hdr.unpack(h)
        data = f.read(incl)
        if len(data) < incl:
            return
        yield sec + frac / res, link, data, orig


def _iter_pcapng(f: IO[bytes], first4: bytes) -> Iterator[tuple[float, int, bytes, int]]:
    endian = "<"
    ifaces: list[tuple[int, float]] = []          # (link_type, ticks per second)
    pending = first4
    while True:
        h = pending + f.read(8 - len(pending))
        pending = b""
        if len(h) < 8:
            return
        if h[:4] == _PCAPNG_SHB:
            bom = f.read(4)
            endian = "<" if bom == b"\x4d\x3c\x2b\x1a" else ">"
            blen = struct.unpack(endian + "I", h[4:8])[0]
            f.read(blen - 12)
            ifaces = []                                # interface ids restart per section
            continue
        btype, blen = struct.unpack(endian + "II", h)
        if blen < 12:
            raise CaptureFormatError("Corrupt pcapng block.")
        body = f.read(blen - 8)
        if len(body) < blen - 8:
            return
        if btype == 1:                                  # Interface Description Block
            link = struct.unpack(endian + "H", body[:2])[0]
            tps = 1e6
            o = 8
            while o + 4 <= len(body) - 4:
                code, ln = struct.unpack(endian + "HH", body[o:o + 4])
                if code == 0:
                    break
                if code == 9 and ln >= 1:              # if_tsresol
                    v = body[o + 4]
                    tps = float(2 ** (v & 0x7F)) if v & 0x80 else float(10 ** v)
                o += 4 + ((ln + 3) & ~3)
            ifaces.append((link, tps))
        elif btype == 6:                                # Enhanced Packet Block
            iid, th, tl, cap, orig = struct.unpack(endian + "IIIII", body[:20])
            link, tps = ifaces[iid] if iid < len(ifaces) else (1, 1e6)
            yield ((th << 32) | tl) / tps, link, body[20:20 + cap], orig
        elif btype == 3:                                # Simple Packet Block (no timestamp)
            orig = struct.unpack(endian + "I", body[:4])[0]
            link = ifaces[0][0] if ifaces else 1
            yield 0.0, link, body[4:4 + orig], orig


def iter_frames(path: str) -> Iterator[tuple[float, int, bytes, int]]:
    f = _open_stream(path)
    try:
        first4 = f.read(4)
        if first4 in _PCAP_MAGICS:
            yield from _iter_pcap(f, first4)
        elif first4 == _PCAPNG_SHB:
            yield from _iter_pcapng(f, first4)
        else:
            raise CaptureFormatError("Not a pcap / pcapng capture.")
    finally:
        f.close()


# ── Header decoding ───────────────────────────────────────────────────────────

def _flags_text(b: int) -> str:
    return "".join(ch for i, ch in enumerate(_TCP_FLAG_LETTERS) if b & (1 << i))


def decode_frame(ts: float, link: int, data: bytes, orig: int) -> dict[str, Any] | None:
    """Decode one link-layer frame into a packet record, or None if it carries no IP."""
    if link == 1:                                       # Ethernet
        if len(data) < 14:
            return None
        et = struct.unpack("!H", data[12:14])[0]
        off = 14
        while et in (0x8100, 0x88A8) and len(data) >= off + 4:   # VLAN tags
            et = struct.unpack("!H", data[off + 2:off + 4])[0]
            off += 4
    elif link == 113:                                   # Linux cooked (SLL)
        et, off = struct.unpack("!H", data[14:16])[0], 16
    elif link in (101, 228, 229, 12, 14):               # raw IP
        et = 0x86DD if data[:1] and data[0] >> 4 == 6 else 0x0800
        off = 0
    elif link == 0:                                     # BSD loopback
        fam = struct.unpack("<I", data[:4])[0]
        et, off = (0x86DD if fam in (24, 28, 30) else 0x0800), 4
    else:
        return None

    if et == 0x0800 and len(data) >= off + 20:
        ihl = (data[off] & 0x0F) * 4
        proto = data[off + 9]
        src = socket.inet_ntoa(data[off + 12:off + 16])
        dst = socket.inet_ntoa(data[off + 16:off + 20])
        frag = struct.unpack("!H", data[off + 6:off + 8])[0] & 0x1FFF
        l4 = off + ihl
        ip_end = off + struct.unpack("!H", data[off + 2:off + 4])[0]
        if frag:                                        # non-first fragment: no L4 header
            proto = -1
    elif et == 0x86DD and len(data) >= off + 40:
        proto = data[off + 6]
        src = socket.inet_ntop(socket.AF_INET6, data[off + 8:off + 24])
        dst = socket.inet_ntop(socket.AF_INET6, data[off + 24:off + 40])
        l4 = off + 40
        ip_end = l4 + struct.unpack("!H", data[off + 4:off + 6])[0]
    else:
        return None

    sport = dport = 0
    flags = ""
    icmp_type = -1
    pstart = l4
    name = _PROTO.get(proto, f"IP-{proto}")
    if proto == 6 and len(data) >= l4 + 14:
        sport, dport = struct.unpack("!HH", data[l4:l4 + 4])
        flags = _flags_text(data[l4 + 13])
        pstart = l4 + (data[l4 + 12] >> 4) * 4
    elif proto == 17 and len(data) >= l4 + 8:
        sport, dport = struct.unpack("!HH", data[l4:l4 + 4])
        pstart = l4 + 8
    elif proto == 1:
        pstart = l4 + 8
        if len(data) > l4:
            icmp_type = data[l4]

    end = min(len(data), ip_end) if ip_end > pstart else len(data)
    payload_len = max(0, (ip_end if ip_end > pstart else len(data)) - pstart)
    keep = b""
    if payload_len and sport not in _ENCRYPTED_PORTS and dport not in _ENCRYPTED_PORTS:
        keep = data[pstart:min(end, pstart + PAYLOAD_KEEP_BYTES)]

    return {
        "timestamp":   ts,
        "src_ip":      src,
        "dst_ip":      dst,
        "src_port":    sport,
        "dst_port":    dport,
        "protocol":    name,
        "size":        orig,
        "flags":       flags,
        "payload_hex": keep.hex(),
        "payload_len": payload_len,
        "icmp_type":   icmp_type,
    }


def iter_records(path: str) -> Iterator[dict[str, Any]]:
    for ts, link, data, orig in iter_frames(path):
        rec = decode_frame(ts, link, data, orig)
        if rec is not None:
            yield rec


def read_records(path: str) -> list[dict[str, Any]]:
    """Read every IP packet of a capture (plain, gzip or zip) into parser-format records."""
    return list(iter_records(path))
