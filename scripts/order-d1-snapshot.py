"""Prepare an authenticated D1 SQL export for import into an empty database."""

import argparse
from contextlib import closing
from graphlib import TopologicalSorter
from itertools import zip_longest
import os
from pathlib import Path
import re
import sqlite3
import sys
from tempfile import TemporaryDirectory


MAX_DUMP_BYTES = 5 * 1024**3
MAX_STATEMENT_BYTES = 100_000
NAME = r'[a-z_][a-z_0-9]*'
IDENTIFIER = rf'(?:"{NAME}"|`{NAME}`|\[{NAME}\]|{NAME})'
IF_NOT_EXISTS = r'(?:IF\s+NOT\s+EXISTS\s+)?'
TABLE = re.compile(rf'CREATE\s+TABLE\s+{IF_NOT_EXISTS}({IDENTIFIER})\s*\(', re.I)
INDEX = re.compile(
    rf'CREATE\s+(?:UNIQUE\s+)?INDEX\s+{IF_NOT_EXISTS}({IDENTIFIER})\s+ON\s+{IDENTIFIER}\s*\(',
    re.I,
)
LITERAL = (
    r"(?:NULL|TRUE|FALSE|'(?:''|[^'])*'|X'[0-9a-f]*'|"
    r"CAST\s*\(\s*X'[0-9a-f]*'\s+AS\s+TEXT\s*\)|"
    r'[+-]?(?:0x[0-9a-f]+|(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:e[+-]?[0-9]+)?))'
)
VALUES = rf'\(\s*{LITERAL}(?:\s*,\s*{LITERAL})*\s*\)'
INSERT = re.compile(
    rf'INSERT\s+INTO\s+({IDENTIFIER})'
    rf'(?:\s*\(\s*{IDENTIFIER}(?:\s*,\s*{IDENTIFIER})*\s*\))?'
    rf'\s+VALUES\s*{VALUES}(?:\s*,\s*{VALUES})*\s*;',
    re.I,
)
SEQUENCE_DELETE = re.compile(
    r'DELETE\s+FROM\s+(?:"sqlite_sequence"|`sqlite_sequence`|\[sqlite_sequence\]|sqlite_sequence)\s*;',
    re.I,
)
DUMP_DIRECTIVE = re.compile(
    r'(?:BEGIN(?:\s+TRANSACTION)?|COMMIT|PRAGMA\s+(?:'
    r'defer_foreign_keys\s*=\s*(?:TRUE|ON|1)|foreign_keys\s*=\s*(?:FALSE|OFF|0)))\s*;',
    re.I,
)
LEADING = re.compile(r'\A(?:\s+|--[^\n]*(?:\n|$)|/\*[\s\S]*?\*/)*')
SCHEMA_FUNCTIONS = {'glob', 'julianday', 'length', 'strftime', 'trim', 'typeof'}


def statements(stream):
    pending = ''
    while chunk := stream.read(8192):
        parts = chunk.split(';')
        for part in parts[:-1]:
            pending += part + ';'
            if len(pending) > MAX_STATEMENT_BYTES:
                raise ValueError('statement too large')
            if sqlite3.complete_statement(pending):
                sql = LEADING.sub('', pending, count=1)
                if len(sql.encode('utf-8')) > MAX_STATEMENT_BYTES:
                    raise ValueError('statement too large')
                yield sql
                pending = ''
        pending += parts[-1]
        if len(pending) > MAX_STATEMENT_BYTES:
            raise ValueError('statement too large')
    if LEADING.sub('', pending, count=1):
        raise ValueError('incomplete statement')


def accepted_statement(sql):
    if DUMP_DIRECTIVE.fullmatch(sql):
        return 'directive', None
    if SEQUENCE_DELETE.fullmatch(sql):
        return 'sequence', None
    for kind, pattern in [('table', TABLE), ('index', INDEX), ('insert', INSERT)]:
        match = pattern.fullmatch(sql) if kind == 'insert' else pattern.match(sql)
        if match:
            name = match[1].strip('"`[]').lower()
            if kind == 'insert' and name == 'sqlite_sequence':
                return 'sequence', None
            if name.startswith(('sqlite_', '_cf_')):
                break
            return kind, name
    raise ValueError('unsupported statement')


def authorize(action, name, detail, database, source):
    if source or database not in (None, 'main'):
        return sqlite3.SQLITE_DENY
    if action in {
        sqlite3.SQLITE_CREATE_TABLE,
        sqlite3.SQLITE_CREATE_INDEX,
        sqlite3.SQLITE_INSERT,
        sqlite3.SQLITE_READ,
        sqlite3.SQLITE_REINDEX,
        sqlite3.SQLITE_SELECT,
        sqlite3.SQLITE_TRANSACTION,
    }:
        return sqlite3.SQLITE_OK
    if action == sqlite3.SQLITE_UPDATE and name == 'sqlite_master':
        return sqlite3.SQLITE_OK
    if action == sqlite3.SQLITE_DELETE and name == 'sqlite_sequence':
        return sqlite3.SQLITE_OK
    if action == sqlite3.SQLITE_FUNCTION and detail.lower() in SCHEMA_FUNCTIONS:
        return sqlite3.SQLITE_OK
    return sqlite3.SQLITE_DENY


def configure(database, foreign_keys):
    database.execute('PRAGMA trusted_schema=OFF')
    database.execute(f'PRAGMA foreign_keys={int(foreign_keys)}')
    database.setlimit(sqlite3.SQLITE_LIMIT_SQL_LENGTH, MAX_STATEMENT_BYTES)
    database.set_authorizer(authorize)


def inventory(database):
    return database.execute(
        'SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name'
    ).fetchall()


def sequence(database, objects):
    if any(name == 'sqlite_sequence' for _, name, _, _ in objects):
        return database.execute(
            'SELECT name,seq FROM sqlite_sequence ORDER BY name'
        ).fetchall()
    return None


def intact(database):
    return (
        database.execute('PRAGMA quick_check').fetchall() == [('ok',)]
        and database.execute('PRAGMA foreign_key_check').fetchone() is None
    )


def same_rows(source, restored, table):
    query = f'SELECT * FROM "{table}" ORDER BY rowid'
    for left, right in zip_longest(source.execute(query), restored.execute(query)):
        if left is None or right is None or left != right:
            return False
        if any(type(a) is not type(b) for a, b in zip(left, right)):
            return False
    return True


def normalize(input_path, output_path):
    if not input_path.is_file() or not 0 < input_path.stat().st_size <= MAX_DUMP_BYTES:
        raise ValueError('invalid source size')
    if os.path.lexists(output_path):
        raise ValueError('output already exists')

    with TemporaryDirectory(prefix='musasabi-restore-', dir=output_path.parent) as work:
        work = Path(work)
        output = work / 'restore.sql'
        with (
            closing(sqlite3.connect(work / 'source.sqlite')) as source,
            closing(sqlite3.connect(work / 'restored.sqlite')) as restored,
            closing(sqlite3.connect(work / 'statements.sqlite')) as spool,
        ):
            configure(source, False)
            configure(restored, True)
            spool.execute('CREATE TABLE inserts (table_name TEXT, sql TEXT)')
            spool.execute('CREATE INDEX ordered_inserts ON inserts(table_name)')
            with input_path.open(encoding='utf-8', newline='') as stream:
                for sql in statements(stream):
                    kind, name = accepted_statement(sql)
                    if kind != 'directive':
                        source.execute(sql)
                    if kind == 'insert':
                        spool.execute('INSERT INTO inserts VALUES (?,?)', (name, sql))
            source.set_authorizer(None)
            objects = inventory(source)
            tables = {
                name: sql for kind, name, _, sql in objects
                if kind == 'table' and name != 'sqlite_sequence'
            }
            parents = {
                name: sorted({parent for (parent,) in source.execute(
                    'SELECT "table" FROM pragma_foreign_key_list(?)', (name,)
                )})
                for name in tables
            }
            sequences = sequence(source, objects)
            if (
                not tables
                or any(set(names) - tables.keys() for names in parents.values())
                or not intact(source)
            ):
                raise ValueError('invalid source schema or data')
            if sequences is not None and (
                len({name for name, _ in sequences}) != len(sequences)
                or any(
                    name not in tables or type(value) is not int or value < 0
                    for name, value in sequences
                )
            ):
                raise ValueError('invalid sequence state')
            ordered = list(TopologicalSorter(parents).static_order())

            output.touch(mode=0o600, exist_ok=False)
            with output.open('w', encoding='utf-8', newline='\n') as stream:
                def emit(sql):
                    restored.execute(sql)
                    stream.write(sql + '\n')

                for name in ordered:
                    emit(tables[name] + ';')
                for kind, _, _, sql in objects:
                    if kind == 'index' and sql:
                        emit(sql + ';')
                for name in ordered:
                    inserts = spool.execute(
                        'SELECT sql FROM inserts WHERE table_name=? ORDER BY rowid',
                        (name.lower(),),
                    )
                    for (sql,) in inserts:
                        emit(sql)
                if sequences is not None:
                    emit('DELETE FROM sqlite_sequence;')
                    for name, value in sequences:
                        emit(f"INSERT INTO sqlite_sequence VALUES ('{name}',{value});")

            restored.set_authorizer(None)
            restored_objects = inventory(restored)
            if (
                output.stat().st_size > MAX_DUMP_BYTES
                or objects != restored_objects
                or sequences != sequence(restored, restored_objects)
                or not intact(restored)
                or any(not same_rows(source, restored, name) for name in ordered)
            ):
                raise ValueError('restore parity check failed')
        # Publish atomically without ever replacing another file.
        os.link(output, output_path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    try:
        normalize(args.source, args.output)
    except (OSError, ValueError, sqlite3.Error):
        # SQLite diagnostics and local paths could include information from the backup.
        print('D1 restore SQL rejected. No output was published.', file=sys.stderr)
        return 1
    print('D1 restore SQL verified with schema, row, sequence and foreign key parity.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
