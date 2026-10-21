import os
import shutil
import sqlite3
import sys

def main():
    base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    sql_path = os.path.join(base_dir, 'backups', 'ruiding-crm-prod-latest.sql')
    if not os.path.exists(sql_path):
        print(f"Error: SQL dump not found at {sql_path}")
        sys.exit(1)

    temp_db_path = os.path.join(base_dir, 'backups', 'temp-restored.sqlite')
    if os.path.exists(temp_db_path):
        os.remove(temp_db_path)

    print("1. Reading SQL file and creating SQLite database...")
    with open(sql_path, 'r', encoding='utf-8') as f:
        sql_content = f.read()

    conn = sqlite3.connect(temp_db_path)
    try:
        conn.executescript(sql_content)
        conn.commit()
    except Exception as e:
        print(f"Error during executescript: {e}")
        conn.close()
        sys.exit(1)

    print("2. Verifying database integrity...")
    fk_errors = conn.execute("PRAGMA foreign_key_check;").fetchall()
    if fk_errors:
        print(f"Warning: {len(fk_errors)} foreign key errors found:")
        for err in fk_errors[:5]:
            print("  ", err)
    else:
        print("  - Foreign key check: PASSED (0 violations)")

    tables_count = conn.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%';").fetchone()[0]
    print(f"  - Total tables: {tables_count}")

    migrations_count = conn.execute("SELECT COUNT(*) FROM d1_migrations;").fetchone()[0]
    print(f"  - Migrations applied: {migrations_count}")

    accounts_count = conn.execute("SELECT COUNT(*) FROM account;").fetchone()[0]
    print(f"  - Accounts count: {accounts_count}")

    contracts_count = conn.execute("SELECT COUNT(*) FROM contract;").fetchone()[0]
    print(f"  - Contracts count: {contracts_count}")

    conn.close()

    print("3. Replacing local Wrangler D1 database...")
    target_dir = os.path.join(base_dir, '.wrangler', 'state', 'v3', 'd1', 'miniflare-D1DatabaseObject')
    target_sqlite = os.path.join(target_dir, '9ba2b04bf514d9facfd57ed57d849e77241a7adc99d1c1545d06688b43d84248.sqlite')
    
    if not os.path.exists(target_dir):
        os.makedirs(target_dir, exist_ok=True)

    # Backup existing local DB if present
    if os.path.exists(target_sqlite):
        backup_local = os.path.join(base_dir, 'backups', 'local-pre-restore-backup.sqlite')
        shutil.copy2(target_sqlite, backup_local)
        print(f"  - Backed up previous local DB to {backup_local}")

    # Copy new DB over
    shutil.copy2(temp_db_path, target_sqlite)
    print(f"  - Copied restored DB to {target_sqlite}")

    # Remove -shm and -wal if present
    shm_file = target_sqlite + "-shm"
    wal_file = target_sqlite + "-wal"
    if os.path.exists(shm_file):
        os.remove(shm_file)
    if os.path.exists(wal_file):
        os.remove(wal_file)

    if os.path.exists(temp_db_path):
        os.remove(temp_db_path)

    print("4. Done! Local D1 database has been successfully updated with production data.")

if __name__ == '__main__':
    main()
