import socket
from typing import Optional


def get_local_ip() -> Optional[str]:
    """Address of this computer on its local network, or None if it is offline"""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        try:
            # Sends nothing: it only makes the system choose the network it would use
            sock.connect(("192.0.2.1", 9))
        except OSError:
            return None
        address = sock.getsockname()[0]
    return None if address.startswith(("127.", "0.")) else address
