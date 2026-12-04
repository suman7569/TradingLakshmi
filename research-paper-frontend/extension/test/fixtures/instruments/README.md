Test-only fixture CSVs in the Kite instruments-dump layout (12 columns, EF-A). Realistic SHAPE,
illustrative VALUES: tokens, lot sizes, strikes and expiries are invented for tests and are not
market facts (A5: production code never reads them).

Valid rows per file and the malformed rows each file contains:
- NSE.csv: 7 valid (2 indices, 5 stocks incl. M&M and BAJAJ-AUTO), 3 malformed
  (field count, non-numeric token, exchange BSE in the NSE file)
- BSE.csv: 3 valid (SENSEX, BANKEX indices, RELIANCE), 1 malformed (bad expiry date)
- NFO.csv: 12 valid (NIFTY FUT + 4 CE/PE across 2 expiries, NIFTY 2 more, RELIANCE CE/PE, INFY CE,
  a quoted name with a comma), 4 malformed (empty lot_size, hex strike, duplicate token,
  duplicate tradingsymbol)
- BFO.csv: 4 valid (SENSEX FUT + CE/PE), 1 malformed (field count)
