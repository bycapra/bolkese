import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { seedLookups } from './seedLookups.js'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dataDir = path.join(rootDir, 'data')
const schemaPath = path.join(rootDir, 'src', 'schema.sql')

fs.mkdirSync(dataDir, { recursive: true })

const db = new Database(path.join(dataDir, 'bolkese.sqlite'))
db.pragma('journal_mode = WAL')
db.pragma('foreign_keys = ON')
db.exec(fs.readFileSync(schemaPath, 'utf8'))

// CREATE TABLE IF NOT EXISTS mevcut tabloyu değiştirmez; eski veritabanlarına sütunu ekle.
const movementColumns = db.prepare('PRAGMA table_info(movements)').all()
if (!movementColumns.some((column) => column.name === 'unit_price')) {
  db.exec('ALTER TABLE movements ADD COLUMN unit_price REAL')
}

seedLookups(db)

export default db
