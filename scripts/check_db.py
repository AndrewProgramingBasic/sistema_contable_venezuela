import pg8000.native

conn = pg8000.native.Connection(
    user="aandra05",
    password="oz9yP!;IQ6:7^#V#Qi?b9Q72b:*').4",
    host="localhost",
    port=5432,
    database="seniat_banco"
)
conn.run("SET search_path TO bancaria, public")
tables = conn.run("""
    SELECT table_name 
    FROM information_schema.tables 
    WHERE table_schema = 'bancaria'
    ORDER BY table_name;
""")
print("Existing tables in bancaria:")
for t in tables:
    print(" -", t[0])
conn.close()
