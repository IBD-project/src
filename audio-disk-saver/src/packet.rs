use std::fmt;

use uuid::Uuid;

/// Minimum header size:
/// 16 B streamer_id + 16 B session_id + 8 B session_start + 8 B session_seq + 8 B start_timestamp.
pub const PACKET_HEADER_LEN: usize = 56;

/// Parsed header of a streamer-to-server audio packet.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PacketHeader {
    pub streamer_id: Uuid,
    pub session_id: Uuid,
    pub session_start: i64,
    pub session_seq: u64,
    pub start_timestamp: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PacketError {
    /// Packet is shorter than the 56-byte header.
    TooShort(usize),
    /// Packet has a valid 56-byte header but zero WebM payload bytes.
    EmptyPayload,
}

impl fmt::Display for PacketError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::TooShort(len) => {
                write!(
                    f,
                    "packet too short: got {len} bytes, expected at least {PACKET_HEADER_LEN}"
                )
            }
            Self::EmptyPayload => write!(f, "packet has empty WebM payload"),
        }
    }
}

impl std::error::Error for PacketError {}

impl PacketHeader {
    /// Parses the 56-byte header and returns the header together with the non-empty WebM slice.
    pub fn parse(packet: &[u8]) -> Result<(Self, &[u8]), PacketError> {
        if packet.len() < PACKET_HEADER_LEN {
            return Err(PacketError::TooShort(packet.len()));
        }
        if packet.len() == PACKET_HEADER_LEN {
            return Err(PacketError::EmptyPayload);
        }

        let streamer_bytes: [u8; 16] = packet[0..16].try_into().expect("slice is 16 bytes");
        let session_bytes: [u8; 16] = packet[16..32].try_into().expect("slice is 16 bytes");
        let session_start = i64::from_le_bytes(packet[32..40].try_into().expect("slice is 8 bytes"));
        let session_seq = u64::from_le_bytes(packet[40..48].try_into().expect("slice is 8 bytes"));
        let start_timestamp =
            i64::from_le_bytes(packet[48..56].try_into().expect("slice is 8 bytes"));

        Ok((
            Self {
                streamer_id: Uuid::from_bytes(streamer_bytes),
                session_id: Uuid::from_bytes(session_bytes),
                session_start,
                session_seq,
                start_timestamp,
            },
            &packet[PACKET_HEADER_LEN..],
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_valid_packet() {
        let streamer_id = Uuid::from_bytes([0x11u8; 16]);
        let session_id = Uuid::from_bytes([0x22u8; 16]);
        let session_start: i64 = 1_700_000_000;
        let session_seq: u64 = 42;
        let start_timestamp: i64 = 1_700_000_042;

        let mut buf = Vec::with_capacity(60);
        buf.extend_from_slice(streamer_id.as_bytes());
        buf.extend_from_slice(session_id.as_bytes());
        buf.extend_from_slice(&session_start.to_le_bytes());
        buf.extend_from_slice(&session_seq.to_le_bytes());
        buf.extend_from_slice(&start_timestamp.to_le_bytes());
        buf.extend_from_slice(&[0x1A, 0x45, 0xDF, 0xA3]);

        let (header, payload) = PacketHeader::parse(&buf).expect("valid packet should parse");
        assert_eq!(header.streamer_id, streamer_id);
        assert_eq!(header.session_id, session_id);
        assert_eq!(header.session_start, session_start);
        assert_eq!(header.session_seq, session_seq);
        assert_eq!(header.start_timestamp, start_timestamp);
        assert_eq!(payload, &[0x1A, 0x45, 0xDF, 0xA3]);
    }

    #[test]
    fn rejects_short_packet() {
        let buf = vec![0u8; PACKET_HEADER_LEN - 1];
        assert_eq!(
            PacketHeader::parse(&buf),
            Err(PacketError::TooShort(PACKET_HEADER_LEN - 1))
        );
    }

    #[test]
    fn rejects_empty_payload() {
        let buf = vec![0u8; PACKET_HEADER_LEN];
        assert_eq!(PacketHeader::parse(&buf), Err(PacketError::EmptyPayload));
    }
}
