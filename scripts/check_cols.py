import os
import pg8000.native

conn = pg8000.native.Connection(
    user="aandra05",
    password=os.environ["PGPASSWORD"],
    host="localhost",
    port=5432,
    database="seniat_banco"
)

conn.run("SET search_path TO bancaria, public")

# Add columns if not exists
conn.run("ALTER TABLE invoices ADD COLUMN IF NOT EXISTS support_file_url TEXT;")
conn.run("ALTER TABLE invoices ADD COLUMN IF NOT EXISTS description TEXT;")

cols = conn.run("""
    SELECT column_name, data_type 
    FROM information_schema.columns 
    WHERE table_schema = 'bancaria' AND table_name = 'invoices'
    ORDER BY ordinal_position
""")
print("Columns in invoices:")
for c in cols:
    print(f" - {c[0]} ({c[1]})")

conn.close()
