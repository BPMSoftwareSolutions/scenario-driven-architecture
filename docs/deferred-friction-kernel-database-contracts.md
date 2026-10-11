# Deferred friction: kernel database read/write contracts

Recorded 2026-10-11 (owner ruling). Status: recognized boundary violation,
deferred; no current unit addresses it.

## The friction

The kernel carries database mechanics in its own contracts: the host
`ReadQuery` execution binding, `DataAccess`, declared reads whose statements are
T-SQL, the migration lifecycle runner (`run-migration` /
`invoke-from-transaction`), and the declared-change transaction executor. The
kernel therefore knows SQL Server: connecting the estate to MongoDB,
PostgreSQL, or any other store would require kernel changes.

## Why it is a violation

Database connection and operations belong to external providers. An estate must
be able to declare a store and its operations without touching SDA; the kernel
should carry no database contract and no query dialect at all. The current read
and write contracts are a layering violation in the existing design.

## Disposition

Deferred for a later restructuring of the read and write seams. This record
exists so the item is not lost; nothing in the current workstream depends on
resolving it first.
