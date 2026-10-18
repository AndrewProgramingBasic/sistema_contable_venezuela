"""Parsers registry and exports."""
from app.parsers.base import BankParser, ParsedStatement, RawRow, ve_amount, dmy
from app.parsers.bdv import BDVParser, parse_bdv
from app.parsers.mercantil import MercantilParser, parse_mercantil

PARSERS: dict[str, BankParser] = {
    "0102": BDVParser(),
    "0105": MercantilParser(),
}

__all__ = [
    "BankParser",
    "ParsedStatement",
    "RawRow",
    "ve_amount",
    "dmy",
    "BDVParser",
    "parse_bdv",
    "MercantilParser",
    "parse_mercantil",
    "PARSERS",
]

