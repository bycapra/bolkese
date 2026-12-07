import { randomUUID } from 'node:crypto'
import { Router } from 'express'
import { averageCost, averageCostForAsset, averageCostsForUser } from '../costBasis.js'
import db from '../db.js'
import { logAmountChange } from '../logMovement.js'
import { requireAuth } from '../middleware/requireAuth.js'

const router = Router()
router.use(requireAuth)

const MANUAL_CODES = new Set(['TRY'])

function toAsset(row, avgCost = null) {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    unit: row.unit,
    amount: row.amount,
    icon: row.icon,
    color: row.color,
    key: row.preset_key,
    price: row.price,
    ask: row.ask,
    avgCost: MANUAL_CODES.has(row.code) ? (row.amount > 0 ? 1 : null) : avgCost,
    change: 0,
  }
}

// undefined: alan gönderilmedi; null: geçersiz değer.
function parseUnitPrice(code, value) {
  if (MANUAL_CODES.has(code)) return 1
  if (value == null || value === '') return undefined
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : null
}

function normalizeCode(value) {
  return String(value || '').trim().toUpperCase()
}

function pricesFor(code, price, ask) {
  if (MANUAL_CODES.has(code)) return { price: 1, ask: 1 }
  const bid = Number(price) || 0
  return { price: bid, ask: Number(ask) || bid }
}

router.get('/', (req, res) => {
  const rows = db.prepare(`
    SELECT * FROM assets WHERE user_id = ? ORDER BY created_at ASC
  `).all(req.user.id)
  const movementsByAsset = averageCostsForUser(db, req.user.id)
  res.json({
    assets: rows.map((row) => toAsset(row, averageCost(movementsByAsset.get(row.id) || [], row.amount))),
  })
})

router.post('/', (req, res) => {
  const name = String(req.body?.name || '').trim()
  const code = normalizeCode(req.body?.code)
  const unit = String(req.body?.unit || '').trim()
  const icon = String(req.body?.icon || 'other')
  const color = String(req.body?.color || '#7C5CC4')
  const presetKey = req.body?.key ? String(req.body.key) : null
  const amount = Math.max(0, Number(req.body?.amount) || 0)

  if (!name || !code || !unit) {
    res.status(400).json({ error: 'Kategori adı, kodu ve birimi zorunludur.' })
    return
  }

  const knownCode = db.prepare('SELECT 1 FROM symbols WHERE code = ?').get(code)
  if (!knownCode) {
    res.status(400).json({ error: 'Geçersiz kod.' })
    return
  }
  const knownUnit = db.prepare('SELECT 1 FROM units WHERE value = ?').get(unit)
  if (!knownUnit) {
    res.status(400).json({ error: 'Geçersiz birim.' })
    return
  }

  const unitPrice = parseUnitPrice(code, req.body?.unitPrice)
  if (unitPrice === null) {
    res.status(400).json({ error: 'Geçersiz birim maliyet.' })
    return
  }

  const { price, ask } = pricesFor(code, req.body?.price, req.body?.ask)
  const now = new Date().toISOString()
  const row = {
    id: randomUUID(),
    user_id: req.user.id,
    name,
    code,
    unit,
    amount,
    icon,
    color,
    preset_key: presetKey,
    price,
    ask,
    created_at: now,
    updated_at: now,
  }

  const createAsset = db.transaction((record) => {
    db.prepare(`
      INSERT INTO assets (
        id, user_id, name, code, unit, amount, icon, color, preset_key, price, ask, created_at, updated_at
      ) VALUES (
        @id, @user_id, @name, @code, @unit, @amount, @icon, @color, @preset_key, @price, @ask, @created_at, @updated_at
      )
    `).run(record)
    logAmountChange(db, {
      userId: record.user_id,
      assetId: record.id,
      name: record.name,
      code: record.code,
      unit: record.unit,
      previousAmount: 0,
      nextAmount: record.amount,
      unitPrice: unitPrice ?? null,
      createdAt: record.created_at,
    })
  })
  createAsset(row)

  res.status(201).json({ asset: toAsset(row, averageCostForAsset(db, row.user_id, row.id, row.amount)) })
})

router.patch('/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM assets WHERE id = ?').get(req.params.id)
  if (!existing) {
    res.status(404).json({ error: 'Kategori bulunamadı.' })
    return
  }
  if (existing.user_id !== req.user.id) {
    res.status(403).json({ error: 'Bu kategori size ait değil.' })
    return
  }

  const amount = req.body?.amount == null
    ? existing.amount
    : Math.max(0, Number(req.body.amount) || 0)

  const unitPrice = parseUnitPrice(existing.code, req.body?.unitPrice)
  if (unitPrice === null) {
    res.status(400).json({ error: 'Geçersiz birim maliyet.' })
    return
  }

  let price = existing.price
  let ask = existing.ask
  if (MANUAL_CODES.has(existing.code)) {
    price = 1
    ask = 1
  } else if (req.body?.price != null || req.body?.ask != null) {
    const next = pricesFor(existing.code, req.body?.price ?? existing.price, req.body?.ask ?? existing.ask)
    price = next.price
    ask = next.ask
  }

  const updatedAt = new Date().toISOString()
  const updateAsset = db.transaction(() => {
    db.prepare(`
      UPDATE assets
      SET amount = ?, price = ?, ask = ?, updated_at = ?
      WHERE id = ? AND user_id = ?
    `).run(amount, price, ask, updatedAt, existing.id, req.user.id)
    logAmountChange(db, {
      userId: existing.user_id,
      assetId: existing.id,
      name: existing.name,
      code: existing.code,
      unit: existing.unit,
      previousAmount: existing.amount,
      nextAmount: amount,
      unitPrice: unitPrice ?? null,
      createdAt: updatedAt,
    })
  })
  updateAsset()

  res.json({
    asset: toAsset(
      { ...existing, amount, price, ask, updated_at: updatedAt },
      averageCostForAsset(db, req.user.id, existing.id, amount),
    ),
  })
})

router.delete('/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM assets WHERE id = ?').get(req.params.id)
  if (!existing) {
    res.status(404).json({ error: 'Kategori bulunamadı.' })
    return
  }
  if (existing.user_id !== req.user.id) {
    res.status(403).json({ error: 'Bu kategori size ait değil.' })
    return
  }

  db.prepare('DELETE FROM assets WHERE id = ? AND user_id = ?').run(existing.id, req.user.id)
  res.json({ ok: true })
})

export default router
