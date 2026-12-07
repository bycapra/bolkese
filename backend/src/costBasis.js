const EPSILON = 1e-9

// Ağırlıklı ortalama maliyet: eklemeler maliyeti artırır, çıkarmalar ortalamayı
// değiştirmeden maliyetten düşer. Fiyatı bilinmeyen bir ekleme varsa veya hareket
// toplamı mevcut miktarla uyuşmuyorsa maliyet bilinmiyor (null) kabul edilir.
export function averageCost(movements, amount) {
  let quantity = 0
  let cost = 0
  let known = true

  for (const movement of movements) {
    if (movement.direction === 'in') {
      if (movement.unit_price == null) known = false
      else cost += movement.quantity * movement.unit_price
      quantity += movement.quantity
      continue
    }

    const average = quantity > EPSILON ? cost / quantity : 0
    quantity = Math.max(0, quantity - movement.quantity)
    cost = quantity > EPSILON ? Math.max(0, cost - average * movement.quantity) : 0
    if (quantity <= EPSILON) known = true
  }

  if (!known || amount <= EPSILON) return null
  if (Math.abs(quantity - amount) > 1e-6 * Math.max(1, amount)) return null
  return cost / quantity
}

const movementsSql = `
  SELECT asset_id, direction, quantity, unit_price FROM movements
  WHERE user_id = ? AND asset_id IS NOT NULL
  ORDER BY created_at ASC, rowid ASC
`

export function averageCostsForUser(db, userId) {
  const byAsset = new Map()
  for (const row of db.prepare(movementsSql).all(userId)) {
    if (!byAsset.has(row.asset_id)) byAsset.set(row.asset_id, [])
    byAsset.get(row.asset_id).push(row)
  }
  return byAsset
}

export function averageCostForAsset(db, userId, assetId, amount) {
  const rows = db.prepare(`
    SELECT direction, quantity, unit_price FROM movements
    WHERE user_id = ? AND asset_id = ?
    ORDER BY created_at ASC, rowid ASC
  `).all(userId, assetId)
  return averageCost(rows, amount)
}
