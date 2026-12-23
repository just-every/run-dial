/** Every table with all its rows, in a stable order: a table WITHOUT ROWID has no rowid to order by, so its key orders it. */
export async function everyRow(db) {
  const tables = (await db.prepare(`SELECT m.name,(SELECT group_concat('"'||c.name||'"') FROM (SELECT name FROM pragma_table_info(m.name) WHERE pk ORDER BY pk) c) AS keys,
    m.sql LIKE '%WITHOUT ROWID%' AS keyed FROM sqlite_master m WHERE m.type='table' AND m.name NOT GLOB 'sqlite_*' AND m.name NOT GLOB '_cf_*' ORDER BY m.name`).all()).results;
  const rows = [];
  // Keep native RPC below its in-flight request bound while reading every table.
  for (let offset = 0; offset < tables.length; offset += 16) rows.push(...await Promise.all(tables.slice(offset, offset + 16)
    .map(async ({ name, keys, keyed }) => [name, (await db.prepare(`SELECT * FROM "${name}" ORDER BY ${keyed ? keys : "rowid"}`).all()).results])));
  return Object.fromEntries(rows);
}
