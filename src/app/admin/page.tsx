'use client'
import { useEffect, useState, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { supabase, Client, Reservation, PACKAGES, SLOTS, fmtDate, daysLeft, getVigencyEnd, ADMIN_EMAIL, isSunday, countsAgainstQuota, displayName, fmt$, DEPOSIT_STATUS, DepositStatus, quotaDate, nextQuotaMonth, RENEWAL_WINDOW_DAYS, daysUntil, fmtShort, CONTRACT_STATUS, renewalContractNumber, Package } from '@/lib/supabase'
import { BillHeader, BillLine } from '@/components/BillLine'

const ADMIN_SECRET = 'Modular2024!'
const DAYS_ES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
const DAYS_ES_SHORT = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
const MONTHS_ES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre']
const IVA = 0.13

function authHeaders() {
  return { 'Content-Type': 'application/json', 'x-admin-secret': ADMIN_SECRET }
}

interface BillingMonth {
  id: string
  client_id: string
  month_start: string
  month_end: string
  package_status: 'pendiente' | 'pagado'
  package_paid_at: string | null
}

export default function AdminPage() {
  const router = useRouter()
  const [tab, setTab] = useState<'calendar' | 'clients' | 'reservations' | 'billing'>('calendar')
  const [calView, setCalView] = useState<'week' | 'month'>('week')
  const [clients, setClients] = useState<Client[]>([])
  const [reservations, setReservations] = useState<Reservation[]>([])
  const [billingMonths, setBillingMonths] = useState<BillingMonth[]>([])
  const [weekOffset, setWeekOffset] = useState(0)
  const [monthOffset, setMonthOffset] = useState(0)
  const [loading, setLoading] = useState(true)
  const [showNewClient, setShowNewClient] = useState(false)
  const [editingClient, setEditingClient] = useState<Client | null>(null)
  const [showNewRes, setShowNewRes] = useState<{ date?: string; slot?: string } | null>(null)
const [editingRes, setEditingRes] = useState<Reservation | null>(null)
  const [filterClient, setFilterClient] = useState('')
const [filterYear, setFilterYear] = useState('')
const [filterMonth, setFilterMonth] = useState('')
  const [billingClient, setBillingClient] = useState('')
  const [billingVigency, setBillingVigency] = useState('')
const [selectedContractMonth, setSelectedContractMonth] = useState<Record<string, number>>({})
  const [alert, setAlert] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null)
const [contracts, setContracts] = useState<any[]>([])
  const [renewing, setRenewing] = useState<{ client: Client; contract: any } | null>(null)
  const [mobileDay, setMobileDay] = useState<string | null>(null)

  useEffect(() => {
    async function checkAuth() {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user || user.email !== ADMIN_EMAIL) router.push('/login')
    }
    checkAuth()
  }, [router])

  async function logout() {
    await supabase.auth.signOut()
    router.push('/login')
  }

  const loadData = useCallback(async () => {
    const [cRes, rRes, bRes, conRes] = await Promise.all([
  fetch('/api/clients'),
  fetch('/api/reservations'),
  fetch('/api/billing'),
  fetch('/api/contracts'),
])
setClients(await cRes.json())
setReservations(await rRes.json())
setBillingMonths(await bRes.json())
setContracts(await conRes.json())
    setLoading(false)
  }, [])

  useEffect(() => { loadData() }, [loadData])

  function getWeekDays() {
    const today = new Date()
    const dow = today.getDay() === 0 ? 7 : today.getDay()
    const monday = new Date(today)
    monday.setDate(today.getDate() - (dow - 1) + weekOffset * 7)
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i); return d
    })
  }

  function getMonthDays() {
    const today = new Date()
    const year = today.getFullYear()
    const month = today.getMonth() + monthOffset
    const ref = new Date(year, month, 1)
    const firstDay = ref.getDay()
    const daysInMonth = new Date(ref.getFullYear(), ref.getMonth() + 1, 0).getDate()
    return { ref, firstDay, daysInMonth }
  }

  const weekDays = getWeekDays()
  const todayStr = (() => {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
})()

  function getRes(dateStr: string, slot: string) {
    return reservations.find(r => r.date === dateStr && r.slot === slot)
  }

  function getResForDay(dateStr: string) {
    return reservations.filter(r => r.date === dateStr)
  }

    function getClientUsage(c: Client) {
    const contract = contracts.find(ct => ct.client_id === c.id && ct.status === 'active')
    let clientRes = reservations.filter(r => r.client_id === c.id)
    if (contract) {
      for (const m of [1, 2, 3]) {
        const mStart = new Date(contract[`month${m}_start`] + 'T00:00:00')
        const mEnd = new Date(contract[`month${m}_end`] + 'T23:59:59')
        const today = new Date()
        if (today >= mStart && today <= mEnd) {
          clientRes = clientRes.filter(r => {
            const rd = new Date(quotaDate(r) + 'T12:00:00')
            return rd >= mStart && rd <= mEnd
          })
          break
        }
      }
    }
    const used = clientRes.filter(r => countsAgainstQuota(r.date, r.slot)).length
    const nights = clientRes.filter(r => r.slot === 'night' && !isSunday(r.date)).length
    const sundays = clientRes.filter(r => isSunday(r.date)).length
    const total = PACKAGES[c.package].dayBlocks
    return { used, nights, sundays, total, remaining: total - used }
  }
  
  function getClientBilling(c: Client, monthNum?: number) {
    const pkg = PACKAGES[c.package]
    const contract = contracts.find(ct => ct.client_id === c.id && ct.status === 'active')
    
    let clientRes = billingReservations(c.id)
    
    // Filtrar por mes del contrato si se especifica
    if (contract && monthNum) {
      const monthKey = `month${monthNum}`
      const mStart = new Date(contract[`${monthKey}_start`] + 'T00:00:00')
      const mEnd = new Date(contract[`${monthKey}_end`] + 'T23:59:59')
      clientRes = clientRes.filter(r => {
        const rd = new Date(quotaDate(r) + 'T12:00:00')
        return rd >= mStart && rd <= mEnd
      })
    }

    const usedQuota = clientRes.filter(r => countsAgainstQuota(r.date, r.slot)).length
    const extraBlocks = Math.max(0, usedQuota - pkg.dayBlocks)
    const extraBlockPrice = (c as any).extra_block_price || 25
    const nightSundayTurns = clientRes
      .filter(r => r.slot === 'night' || isSunday(r.date))
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(pkg.nightBlocks)
    const nights = nightSundayTurns.filter(r => !isSunday(r.date)).length
    const sundays = nightSundayTurns.filter(r => isSunday(r.date)).length
    const baseNeto = pkg.price
    const nightNeto = nights * c.night_price
    const sundayNeto = sundays * (c.sunday_price || 25)
    const extraBlockNeto = extraBlocks * extraBlockPrice
    const totalNeto = baseNeto + nightNeto + sundayNeto + extraBlockNeto
    return {
      baseNeto, nightNeto, sundayNeto, extraBlockNeto, totalNeto,
      baseIva: baseNeto * IVA, nightIva: nightNeto * IVA, sundayIva: sundayNeto * IVA,
      extraBlockIva: extraBlockNeto * IVA,
      totalIva: totalNeto * IVA, totalConIva: totalNeto * (1 + IVA),
      nights, sundays, extraBlocks, extraBlockPrice,
    }
  }

  function getExtraReservations(c: Client) {
    const now = new Date()
    return reservations
      .filter(r => r.client_id === c.id && (r.slot === 'night' || isSunday(r.date)))
      .map(r => {
        const resDate = new Date(r.date + 'T23:59:00')
        const slotEnd = r.slot === 'night' ? new Date(r.date + 'T21:00:00') : new Date(r.date + 'T23:59:00')
        let chargeStatus = (r as any).charge_status || 'programado'
        if (chargeStatus === 'programado' && slotEnd < now) chargeStatus = 'por_cobrar'
        return { ...r, chargeStatus }
      })
      .sort((a, b) => a.date.localeCompare(b.date))
  }

  function getCurrentBillingMonth(c: Client) {
    return billingMonths.find(b => b.client_id === c.id &&
      new Date(b.month_start + 'T00:00:00') <= new Date() &&
      new Date(b.month_end + 'T23:59:59') >= new Date()
    )
  }

  async function togglePackageStatus(c: Client, monthNum: number) {
    const contract = contracts.find(ct => ct.client_id === c.id && ct.status === 'active')
    const monthKey = `month${monthNum}`
    const monthStart = contract ? contract[`${monthKey}_start`] : fmtDate(new Date(c.start_date))
    const monthEnd = contract ? contract[`${monthKey}_end`] : fmtDate(getVigencyEnd(c.start_date))
    
    const current = billingMonths.find(b => b.client_id === c.id && b.month_start === monthStart)
    const newStatus = current?.package_status === 'pagado' ? 'pendiente' : 'pagado'

    await fetch('/api/billing', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: c.id,
        month_start: monthStart,
        month_end: monthEnd,
        package_status: newStatus,
        contract_month: monthNum,
      }),
    })
    await loadData()
  }

  async function markChargeStatus(reservationId: string, status: string) {
    await fetch(`/api/reservations/${reservationId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ charge_status: status }),
    })
    await loadData()
  }

  async function markAllExtras(c: Client, status: string) {
    const extras = getExtraReservations(c).filter(r => r.chargeStatus !== 'programado')
    await Promise.all(extras.map(r =>
      fetch(`/api/reservations/${r.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ charge_status: status }),
      })
    ))
    loadData()
  }

  async function deleteReservation(id: string, isPast: boolean) {
  if (isPast) {
    if (!confirm('⚠️ Esta reserva es del pasado. ¿Estás seguro de que quieres eliminarla?')) return
    if (!confirm('Segunda confirmación: se eliminará del historial permanentemente. ¿Continuar?')) return
  } else {
    if (!confirm('¿Cancelar esta reserva?')) return
  }
  await fetch(`/api/reservations/${id}`, { method: 'DELETE', headers: authHeaders() })
  loadData()
}

async function editReservation(id: string, date: string, slot: string) {
  await fetch(`/api/reservations/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ date, slot }),
  })
  loadData()
}

  // ── Renovaciones ──
  async function renewContract(prev: any, pkg: string, start_date: string) {
    const res = await fetch('/api/contracts', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ action: 'renew', previous_contract_id: prev.id, package: pkg, start_date }),
    })
    const json = await res.json()
    if (!res.ok) { setAlert({ type: 'err', msg: json.error }); return false }
    setAlert({ type: 'ok', msg: `✅ Renovación registrada: ${json.contract_number} desde el ${fmtShort(json.month1_start)}.` })
    await loadData()
    return true
  }

  async function finishContract(ct: any) {
    if (!confirm(`¿Finalizar el contrato ${ct.contract_number}? Pasará al historial y el cliente ya no podrá reservar después de su fecha de fin. Recuerda actualizar el estado del depósito en "editar".`)) return
    const res = await fetch('/api/contracts', { method: 'PATCH', headers: authHeaders(), body: JSON.stringify({ id: ct.id, status: 'finished' }) })
    const json = await res.json()
    if (!res.ok) { setAlert({ type: 'err', msg: json.error }); return }
    setAlert({ type: 'ok', msg: `Contrato ${ct.contract_number} finalizado.` })
    loadData()
  }

  async function cancelRenewal(ct: any) {
    const resCount = reservations.filter(r => r.client_id === ct.client_id && r.date >= ct.month1_start && r.date <= ct.month3_end).length
    const warn = resCount > 0 ? `\n\nOjo: el cliente ya tiene ${resCount} reserva${resCount > 1 ? 's' : ''} en ese periodo. Quedarán registradas, pero fuera de contrato.` : ''
    if (!confirm(`¿Anular la renovación ${ct.contract_number}?${warn}`)) return
    const res = await fetch('/api/contracts', { method: 'PATCH', headers: authHeaders(), body: JSON.stringify({ id: ct.id, status: 'cancelled' }) })
    const json = await res.json()
    if (!res.ok) { setAlert({ type: 'err', msg: json.error }); return }
    setAlert({ type: 'ok', msg: `Renovación ${ct.contract_number} anulada.` })
    loadData()
  }

  async function deleteClient(id: string) {
    if (!confirm('¿Eliminar cliente y todas sus reservas?')) return
    await fetch(`/api/clients/${id}`, { method: 'DELETE', headers: authHeaders() })
    loadData()
  }
  function printClientBilling(c: Client) {
 const pkg = PACKAGES[c.package]
const contract = contracts.find(ct => ct.client_id === c.id && ct.status === 'active')
const today3 = new Date()
const currentMonth = contract ? (
  today3 >= new Date(contract.month1_start) && today3 <= new Date(contract.month1_end + 'T23:59:59') ? 1 :
  today3 >= new Date(contract.month2_start) && today3 <= new Date(contract.month2_end + 'T23:59:59') ? 2 :
  today3 >= new Date(contract.month3_start) && today3 <= new Date(contract.month3_end + 'T23:59:59') ? 3 : 1
) : 1
const selectedMonth = selectedContractMonth[c.id] || currentMonth
const b = getClientBilling(c, selectedMonth)
  const end = getVigencyEnd(c.start_date)
  const contractForStatus = contracts.find(ct => ct.client_id === c.id && ct.status === 'active')
const monthKeyStatus = contractForStatus ? contractForStatus[`month${selectedMonth}_start`] : null
const billingMonth = billingMonths.find(b => b.client_id === c.id && b.month_start === monthKeyStatus) || getCurrentBillingMonth(c)
const pkgStatus = billingMonth?.package_status || 'pendiente'
  const extraRes = getExtraReservations(c).filter(r => {
  if (!contract) return true
  const rd = new Date(r.date + 'T12:00:00')
  const mStart = new Date(contract[`month${selectedMonth}_start`] + 'T00:00:00')
  const mEnd = new Date(contract[`month${selectedMonth}_end`] + 'T23:59:59')
  return rd >= mStart && rd <= mEnd
}).slice(pkg.nightBlocks)
  const extraBlockRes = billingReservations(c.id).filter(r => {
  if (!countsAgainstQuota(r.date, r.slot)) return false
  if (!contract) return true
  const rd = new Date(quotaDate(r) + 'T12:00:00')
  const mStart = new Date(contract[`month${selectedMonth}_start`] + 'T00:00:00')
  const mEnd = new Date(contract[`month${selectedMonth}_end`] + 'T23:59:59')
  return rd >= mStart && rd <= mEnd
}).slice(pkg.dayBlocks)
  const today = new Date().toLocaleDateString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric' })

  const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8"/>
  <title>Facturación — ${displayName(c)}</title>
  <style>
    body { font-family: sans-serif; padding: 40px; color: #1e293b; font-size: 14px; }
    h1 { font-size: 22px; margin-bottom: 4px; }
    .sub { color: #64748b; font-size: 13px; margin-bottom: 24px; }
    table { width: 100%; border-collapse: collapse; margin-top: 16px; }
    th { background: #f8fafc; text-align: left; padding: 8px 12px; font-size: 12px; color: #94a3b8; border-bottom: 1px solid #e2e8f0; }
    td { padding: 10px 12px; border-bottom: 1px solid #f1f5f9; font-size: 13px; }
    .right { text-align: right; }
    .total-row td { font-weight: 700; background: #f8fafc; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 99px; font-size: 11px; }
    .pagado { background: #f0fdf4; color: #16a34a; }
    .pendiente { background: #fffbeb; color: #d97706; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; }
    .logo { font-size: 18px; font-weight: 700; color: #1e293b; }
    .date { color: #94a3b8; font-size: 12px; }
    hr { border: none; border-top: 1px solid #e2e8f0; margin: 20px 0; }
    .footer { margin-top: 40px; color: #94a3b8; font-size: 11px; text-align: center; }
  </style>
</head>
<body>
  <div class="header">
    <div class="logo">Modulare Flex Office</div>
    <div class="date">Emitido: ${today}</div>
  </div>
  <hr/>
  <h1>${displayName(c)}</h1>
  <div class="sub">
  Paquete ${pkg.label}${contract ? ` · ${contract.contract_number} · Mes ${selectedMonth}/3` : ''}<br/>
  ${contract 
    ? `${new Date(contract[`month${selectedMonth}_start`] + 'T12:00:00').toLocaleDateString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric' })} → ${new Date(contract[`month${selectedMonth}_end`] + 'T12:00:00').toLocaleDateString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric' })}`
    : `Vigencia hasta ${end.toLocaleDateString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric' })}`
  }
</div>
  <table>
    <thead>
      <tr>
        <th>Concepto</th>
        <th class="right">Neto</th>
        <th class="right">IVA 13%</th>
        <th class="right">Total</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>
          Paquete ${pkg.label} (${pkg.dayBlocks} turnos de día + ${pkg.nightBlocks} de noche/domingo)
          <br/><span class="badge ${pkgStatus === 'pagado' ? 'pagado' : 'pendiente'}">${pkgStatus === 'pagado' ? '✓ Pagado' : '⏳ Pendiente'}</span>
        </td>
        <td class="right">$${b.baseNeto.toFixed(2)}</td>
        <td class="right">$${b.baseIva.toFixed(2)}</td>
        <td class="right">$${(b.baseNeto + b.baseIva).toFixed(2)}</td>
      </tr>
      ${b.nights > 0 ? `<tr>
  <td>
    Noches extra (${b.nights} × $${c.night_price.toFixed(2)})
    <div style="margin-top:6px;">
      ${extraRes.filter(r => r.slot === 'night' && !isSunday(r.date)).map(r =>
        '<div style="font-size:11px; color:#64748b; display:flex; justify-content:space-between; padding:2px 0;">' +
        '<span>' + new Date(r.date + 'T12:00:00').toLocaleDateString('es-SV', { weekday: 'short', day: '2-digit', month: '2-digit' }) + '</span>' +
        '<span style="color:' + (r.chargeStatus === 'cobrado' ? '#16a34a' : r.chargeStatus === 'por_cobrar' ? '#d97706' : '#94a3b8') + '">' +
        (r.chargeStatus === 'cobrado' ? '✓ Cobrado' : r.chargeStatus === 'por_cobrar' ? '⏳ Por cobrar' : '🔒 Programado') +
        '</span></div>'
      ).join('')}
    </div>
  </td>
  <td class="right">$${b.nightNeto.toFixed(2)}</td>
  <td class="right">$${b.nightIva.toFixed(2)}</td>
  <td class="right">$${(b.nightNeto + b.nightIva).toFixed(2)}</td>
</tr>` : ''}
      ${b.sundays > 0 ? `<tr>
  <td>
    Domingos (${b.sundays} × $${(c.sunday_price || 25).toFixed(2)})
    <div style="margin-top:6px;">
      ${extraRes.filter(r => isSunday(r.date)).map(r =>
        '<div style="font-size:11px; color:#64748b; display:flex; justify-content:space-between; padding:2px 0;">' +
        '<span>' + new Date(r.date + 'T12:00:00').toLocaleDateString('es-SV', { weekday: 'short', day: '2-digit', month: '2-digit' }) + '</span>' +
        '<span style="color:' + (r.chargeStatus === 'cobrado' ? '#16a34a' : r.chargeStatus === 'por_cobrar' ? '#d97706' : '#94a3b8') + '">' +
        (r.chargeStatus === 'cobrado' ? '✓ Cobrado' : r.chargeStatus === 'por_cobrar' ? '⏳ Por cobrar' : '🔒 Programado') +
        '</span></div>'
      ).join('')}
    </div>
  </td>
        <td class="right">$${b.sundayNeto.toFixed(2)}</td>
        <td class="right">$${b.sundayIva.toFixed(2)}</td>
        <td class="right">$${(b.sundayNeto + b.sundayIva).toFixed(2)}</td>
      </tr>` : ''}
     ${b.extraBlocks > 0 ? `<tr>
  <td>
    Bloques extra (${b.extraBlocks} × $${b.extraBlockPrice.toFixed(2)})
    <div style="margin-top:6px;">
      ${extraBlockRes.map(r =>
        '<div style="font-size:11px; color:#64748b; display:flex; justify-content:space-between; padding:2px 0;">' +
        '<span>' + new Date(r.date + 'T12:00:00').toLocaleDateString('es-SV', { weekday: 'short', day: '2-digit', month: '2-digit' }) + '</span>' +
        '<span style="color:' + ((r as any).charge_status === 'cobrado' ? '#16a34a' : (r as any).charge_status === 'por_cobrar' ? '#d97706' : '#94a3b8') + '">' +
        ((r as any).charge_status === 'cobrado' ? '✓ Cobrado' : (r as any).charge_status === 'por_cobrar' ? '⏳ Por cobrar' : '🔒 Programado') +
        '</span></div>'
      ).join('')}
    </div>
  </td>
  <td class="right">$${b.extraBlockNeto.toFixed(2)}</td>
  <td class="right">$${b.extraBlockIva.toFixed(2)}</td>
  <td class="right">$${(b.extraBlockNeto + b.extraBlockIva).toFixed(2)}</td>
</tr>` : ''}
      <tr class="total-row">
        <td>Total</td>
        <td class="right">$${b.totalNeto.toFixed(2)}</td>
        <td class="right">$${b.totalIva.toFixed(2)}</td>
        <td class="right">$${b.totalConIva.toFixed(2)}</td>
      </tr>
    </tbody>
  </table>
  <div class="footer">Este documento es informativo. Modulare Flex Office.</div>
</body>
</html>`

  const win = window.open('', '_blank')
  if (win) { win.document.write(html); win.document.close(); win.print() }
}

  const slotColors: Record<string, string> = {
    morning: 'bg-blue-50 border-blue-300 text-blue-800',
    afternoon: 'bg-green-50 border-green-300 text-green-800',
    night: 'bg-amber-50 border-amber-300 text-amber-800',
  }
  const slotDots: Record<string, string> = {
    morning: 'bg-blue-400', afternoon: 'bg-green-400', night: 'bg-amber-400',
  }

  if (loading) return <div className="min-h-screen flex items-center justify-center text-slate-400">Cargando datos…</div>

  const { ref: monthRef, firstDay, daysInMonth } = getMonthDays()
  const billingClients = clients.filter(c => {
    if (billingClient && c.id !== billingClient) return false
    if (billingVigency === 'active' && daysLeft(c.start_date) <= 0) return false
    if (billingVigency === 'expired' && daysLeft(c.start_date) > 0) return false
    return true
  })

  const billingReservations = (clientId: string) => reservations.filter(r => r.client_id === clientId)
  const totalNetoMes = billingClients.reduce((sum, c) => {
  const contract = contracts.find(ct => ct.client_id === c.id && ct.status === 'active')
  const today3 = new Date()
  const currentMonth = contract ? (
    today3 >= new Date(contract.month1_start) && today3 <= new Date(contract.month1_end + 'T23:59:59') ? 1 :
    today3 >= new Date(contract.month2_start) && today3 <= new Date(contract.month2_end + 'T23:59:59') ? 2 :
    today3 >= new Date(contract.month3_start) && today3 <= new Date(contract.month3_end + 'T23:59:59') ? 3 : 1
  ) : 1
  const selectedMonth = selectedContractMonth[c.id] || currentMonth
  return sum + getClientBilling(c, selectedMonth).totalNeto
}, 0)
const totalIvaMes = totalNetoMes * IVA
const totalConIvaMes = totalNetoMes * (1 + IVA)

  return (
    <div className="min-h-screen bg-slate-50 pb-24 sm:pb-0">
      <nav className="bg-white border-b border-slate-200 px-4 py-2.5 sm:py-3 flex items-center gap-2 sm:gap-3 sticky top-0 z-30">
        <div className="flex items-center gap-2 sm:gap-3 mr-auto min-w-0">
  <img
    src="/Logo%20M%20Negro.png"
    alt="Modulare"
    className="w-8 h-8 sm:w-10 sm:h-10 object-contain flex-shrink-0"
  />
  <span className="text-base sm:text-xl font-semibold text-slate-800 truncate" style={{ fontFamily: 'Fraunces, serif' }}>Modulare Flex Office</span>
</div>
        <span className="hidden sm:inline text-xs text-blue-600 bg-blue-50 px-2 py-1 rounded-full">Admin</span>
        <div className="hidden sm:flex items-center gap-1">
        {(['calendar', 'clients', 'reservations', 'billing'] as const).map(t => (
          <button key={t} onClick={() => setTab(t)}
            className={`text-sm px-3 py-1.5 rounded-lg transition-all ${tab === t ? 'bg-slate-100 font-medium' : 'text-slate-500 hover:text-slate-700'}`}>
            {t === 'calendar' ? '📅 Calendario' : t === 'clients' ? '👥 Clientes' : t === 'reservations' ? '📋 Reservas' : '💰 Facturación'}
          </button>
        ))}
        </div>
        <button onClick={() => setShowNewClient(true)} className="bg-blue-600 text-white text-sm px-3 py-1.5 rounded-lg hover:bg-blue-700 flex-shrink-0 whitespace-nowrap">+ Cliente</button>
        <button onClick={logout} className="text-xs text-slate-400 hover:text-slate-600 px-1 py-2 flex-shrink-0">Salir</button>
      </nav>

      {/* Barra de pestañas inferior (solo teléfono) */}
      <div className="sm:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 pb-safe">
        <div className="grid grid-cols-4">
          {(['calendar', 'clients', 'reservations', 'billing'] as const).map(t => (
            <button key={t} onClick={() => { setTab(t); window.scrollTo({ top: 0 }) }}
              className={`flex flex-col items-center justify-center gap-0.5 py-2 text-[11px] ${tab === t ? 'text-blue-600 font-semibold' : 'text-slate-400'}`}>
              <span className="text-xl leading-none">{t === 'calendar' ? '📅' : t === 'clients' ? '👥' : t === 'reservations' ? '📋' : '💰'}</span>
              {t === 'calendar' ? 'Calendario' : t === 'clients' ? 'Clientes' : t === 'reservations' ? 'Reservas' : 'Facturación'}
            </button>
          ))}
        </div>
      </div>

      {alert && (
        <div className={`mx-3 sm:mx-4 mt-3 sm:mt-4 p-3 rounded-xl text-sm flex items-start gap-2 ${alert.type === 'ok' ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-700 border border-red-200'}`}>
          <span className="flex-1 min-w-0 break-words">{alert.msg}</span> <button onClick={() => setAlert(null)} aria-label="Cerrar" className="opacity-50 px-1 flex-shrink-0">✕</button>
        </div>
      )}

      <div className="p-3 sm:p-4 max-w-6xl mx-auto">

        {/* ── CALENDAR ── */}
        {tab === 'calendar' && (
          <div className="bg-white rounded-2xl border border-slate-200 p-3 sm:p-4">
            <div className="flex items-center gap-2 mb-4 flex-wrap">
              <h2 className="font-semibold text-slate-700 mr-auto w-full sm:w-auto">
                {calView === 'week'
                  ? `${weekDays[0].toLocaleDateString('es-SV', { day: 'numeric', month: 'short' })} – ${weekDays[6].toLocaleDateString('es-SV', { day: 'numeric', month: 'short', year: 'numeric' })}`
                  : `${MONTHS_ES[monthRef.getMonth()]} ${monthRef.getFullYear()}`}
              </h2>
              <div className="flex bg-slate-100 rounded-lg p-0.5 gap-0.5">
                <button onClick={() => setCalView('week')} className={`text-xs px-3 py-1.5 rounded-md transition-all ${calView === 'week' ? 'bg-white shadow-sm font-medium' : 'text-slate-500'}`}>Semana</button>
                <button onClick={() => setCalView('month')} className={`text-xs px-3 py-1.5 rounded-md transition-all ${calView === 'month' ? 'bg-white shadow-sm font-medium' : 'text-slate-500'}`}>Mes</button>
              </div>
              <div className="flex items-center">
              {calView === 'week' ? (
                <>
                  <button onClick={() => setWeekOffset(w => w - 1)} className="w-9 h-9 flex items-center justify-center rounded-lg hover:bg-slate-100 text-lg" aria-label="Semana anterior">‹</button>
                  <button onClick={() => setWeekOffset(0)} className="text-xs px-2 h-9 rounded-lg hover:bg-slate-100">Hoy</button>
                  <button onClick={() => setWeekOffset(w => w + 1)} className="w-9 h-9 flex items-center justify-center rounded-lg hover:bg-slate-100 text-lg" aria-label="Semana siguiente">›</button>
                </>
              ) : (
                <>
                  <button onClick={() => { setMonthOffset(m => m - 1); setMobileDay(null) }} className="w-9 h-9 flex items-center justify-center rounded-lg hover:bg-slate-100 text-lg" aria-label="Mes anterior">‹</button>
                  <button onClick={() => { setMonthOffset(0); setMobileDay(null) }} className="text-xs px-2 h-9 rounded-lg hover:bg-slate-100">Hoy</button>
                  <button onClick={() => { setMonthOffset(m => m + 1); setMobileDay(null) }} className="w-9 h-9 flex items-center justify-center rounded-lg hover:bg-slate-100 text-lg" aria-label="Mes siguiente">›</button>
                </>
              )}
              </div>
              <button onClick={() => setShowNewRes({})} className="text-sm bg-blue-600 text-white px-3 py-1.5 rounded-lg hover:bg-blue-700 ml-auto sm:ml-0 whitespace-nowrap">+ Reserva</button>
            </div>

            {calView === 'week' && (
              <>
                {/* Teléfono: un día por fila, los 3 turnos como columnas */}
                <div className="sm:hidden">
                  <div className="grid grid-cols-[44px_repeat(3,minmax(0,1fr))] gap-1 mb-1 text-[11px] text-slate-400 text-center">
                    <div />
                    <div>☀️ 7–12</div>
                    <div>🌤️ 1–5</div>
                    <div>🌙 6–9</div>
                  </div>
                  <div className="space-y-1">
                    {weekDays.map(d => {
                      const dateStr = fmtDate(d)
                      const isDom = d.getDay() === 0
                      const isTodayD = dateStr === todayStr
                      return (
                        <div key={dateStr} className="grid grid-cols-[44px_repeat(3,minmax(0,1fr))] gap-1">
                          <div className={`flex flex-col items-center justify-center rounded-xl text-xs leading-tight ${isTodayD ? 'bg-blue-50 text-blue-600' : isDom ? 'bg-purple-50 text-purple-500' : 'text-slate-400'}`}>
                            <span>{DAYS_ES[d.getDay()]}</span>
                            <span className="font-semibold text-sm">{d.getDate()}</span>
                          </div>
                          {(['morning', 'afternoon', 'night'] as const).map(slot => {
                            const res = getRes(dateStr, slot)
                            const client = res ? clients.find(c => c.id === res.client_id) : null
                            return (
                              <button key={slot}
                                onClick={() => res ? setEditingRes(res) : setShowNewRes({ date: dateStr, slot })}
                                className={`h-12 min-w-0 rounded-xl border flex items-center justify-center px-1 text-center transition-all
                                  ${res ? slotColors[slot] : isDom ? 'border-purple-100 bg-purple-50' : 'border-slate-100 bg-slate-50 active:bg-blue-50'}`}>
                                {client
                                  ? <span className="text-xs font-medium leading-tight line-clamp-2 break-words">{displayName(client).split(' ')[0]}</span>
                                  : <span className={`text-lg ${isDom ? 'text-purple-200' : 'text-slate-200'}`}>+</span>}
                              </button>
                            )
                          })}
                        </div>
                      )
                    })}
                  </div>
                </div>

                {/* Computadora / tablet: semana en columnas */}
                <div className="hidden sm:grid gap-1" style={{ gridTemplateColumns: '64px repeat(7, minmax(0, 1fr))' }}>
                  <div />
                  {weekDays.map(d => {
                    const isDom = d.getDay() === 0
                    return (
                      <div key={d.toISOString()} className={`text-center text-xs font-medium py-1 rounded-lg ${fmtDate(d) === todayStr ? 'bg-blue-50 text-blue-600' : isDom ? 'bg-purple-50 text-purple-500' : 'text-slate-400'}`}>
                        {DAYS_ES[d.getDay()]}<br /><span className="font-semibold text-sm">{d.getDate()}</span>
                      </div>
                    )
                  })}
                  {(['morning', 'afternoon', 'night'] as const).map(slot => (
                    <>
                      <div key={slot + '-label'} className="flex flex-col items-end justify-center pr-2 text-xs text-slate-400">
                        <span>{SLOTS[slot].emoji}</span>
                        <span>{slot === 'morning' ? '7–12' : slot === 'afternoon' ? '1–5' : '6–9'}</span>
                      </div>
                      {weekDays.map(d => {
                        const dateStr = fmtDate(d)
                        const res = getRes(dateStr, slot)
                        const client = res ? clients.find(c => c.id === res.client_id) : null
                        const isDom = d.getDay() === 0
                        return (
                          <div key={dateStr + slot}
                            onClick={() => res ? setEditingRes(res) : setShowNewRes({ date: dateStr, slot })}
                            className={`min-h-12 rounded-xl border cursor-pointer transition-all flex flex-col items-center justify-center text-center p-1
                              ${res ? slotColors[slot] : isDom ? 'border-purple-100 bg-purple-50 hover:border-purple-300' : 'border-slate-100 bg-slate-50 hover:border-blue-300 hover:bg-blue-50'}`}>
                            {client ? <span className="text-xs font-medium leading-tight truncate w-full">{displayName(client).split(' ')[0]}</span> : <span className={`text-lg ${isDom ? 'text-purple-200' : 'text-slate-200'}`}>+</span>}
                          </div>
                        )
                      })}
                    </>
                  ))}
                </div>
                <div className="flex gap-x-4 gap-y-1 mt-3 text-xs text-slate-400 flex-wrap">
                  <span><span className="inline-block w-3 h-3 rounded bg-blue-200 mr-1" />Mañana</span>
                  <span><span className="inline-block w-3 h-3 rounded bg-green-200 mr-1" />Tarde</span>
                  <span><span className="inline-block w-3 h-3 rounded bg-amber-200 mr-1" />Noche extra</span>
                  <span><span className="inline-block w-3 h-3 rounded bg-purple-100 mr-1" />Domingo</span>
                  <span className="w-full sm:w-auto sm:ml-auto">Toca una casilla libre para reservar · ocupada para editar</span>
                </div>
              </>
            )}

            {calView === 'month' && (
              <>
                <div className="grid grid-cols-7 gap-1 mb-1">
                  {DAYS_ES_SHORT.map((d, i) => (
                    <div key={d} className={`text-center text-xs font-medium py-1 ${i === 0 ? 'text-purple-400' : 'text-slate-400'}`}>{d}</div>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-1">
                  {Array.from({ length: firstDay }).map((_, i) => <div key={'empty-' + i} />)}
                  {Array.from({ length: daysInMonth }).map((_, i) => {
                    const day = i + 1
                    const dateStr = `${monthRef.getFullYear()}-${String(monthRef.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
                    const dayRes = getResForDay(dateStr)
                    const isToday = dateStr === todayStr
                    const isDom = new Date(dateStr + 'T12:00:00').getDay() === 0
                    const isPicked = mobileDay === dateStr
                    return (
                      <div key={dateStr} onClick={() => {
                          if (window.matchMedia('(min-width: 640px)').matches) setShowNewRes({ date: dateStr })
                          else setMobileDay(isPicked ? null : dateStr)
                        }}
                        className={`min-h-12 sm:min-h-16 min-w-0 rounded-xl border p-1 sm:p-1.5 transition-all cursor-pointer
                          ${isPicked ? 'border-blue-500 ring-1 ring-blue-500 bg-blue-50' : isToday ? 'border-blue-300 bg-blue-50' : isDom ? 'border-purple-100 bg-purple-50 hover:border-purple-300' : 'border-slate-100 hover:border-slate-300'}`}>
                        <div className={`text-xs font-semibold mb-1 ${isToday ? 'text-blue-600' : isDom ? 'text-purple-500' : 'text-slate-500'}`}>{day}</div>
                        {/* Teléfono: puntos por turno */}
                        <div className="sm:hidden flex flex-wrap gap-0.5">
                          {dayRes.map(r => <span key={r.id} className={`w-2 h-2 rounded-full ${slotDots[r.slot]}`} />)}
                        </div>
                        <div className="hidden sm:flex flex-col gap-0.5">
                          {dayRes.map(r => {
                            const c = clients.find(x => x.id === r.client_id)
                            return (
                              <div key={r.id} onClick={e => { e.stopPropagation(); setEditingRes(r) }}
                                className={`flex items-center gap-1 px-1 py-0.5 rounded text-xs cursor-pointer hover:opacity-75
                                  ${r.slot === 'morning' ? 'bg-blue-100 text-blue-700' : r.slot === 'afternoon' ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-700'}`}>
                                <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${slotDots[r.slot]}`} />
                                <span className="truncate">{c ? displayName(c).split(' ')[0] : ''}</span>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    )
                  })}
                </div>
                {/* Teléfono: detalle del día tocado */}
                {mobileDay && (
                  <div className="sm:hidden mt-3 rounded-xl border border-slate-200 p-3">
                    <div className="flex items-center gap-2 mb-2">
                      <span className="text-sm font-semibold text-slate-700 capitalize mr-auto">
                        {new Date(mobileDay + 'T12:00:00').toLocaleDateString('es-SV', { weekday: 'long', day: 'numeric', month: 'long' })}
                      </span>
                      <button onClick={() => setShowNewRes({ date: mobileDay })} className="text-sm bg-blue-600 text-white px-3 py-1.5 rounded-lg">+ Reservar</button>
                    </div>
                    {(['morning', 'afternoon', 'night'] as const).map(slot => {
                      const r = getRes(mobileDay, slot)
                      const c = r ? clients.find(x => x.id === r.client_id) : null
                      return (
                        <button key={slot} onClick={() => r ? setEditingRes(r) : setShowNewRes({ date: mobileDay, slot })}
                          className={`w-full flex items-center gap-2 text-left px-3 py-2.5 rounded-xl mb-1 last:mb-0 border ${r ? slotColors[slot] : 'border-slate-100 bg-slate-50'}`}>
                          <span className="text-sm w-24 flex-shrink-0">{SLOTS[slot].emoji} {SLOTS[slot].label.replace(' extra', '')}</span>
                          <span className={`text-sm flex-1 min-w-0 truncate ${r ? 'font-medium' : 'text-slate-300'}`}>{c ? displayName(c) : 'Libre'}</span>
                          <span className="text-xs opacity-60 flex-shrink-0">{r ? 'Editar' : '+'}</span>
                        </button>
                      )
                    })}
                  </div>
                )}
                <div className="flex gap-x-4 gap-y-1 mt-3 text-xs text-slate-400 flex-wrap">
                  <span><span className="inline-block w-3 h-3 rounded bg-blue-200 mr-1" />Mañana</span>
                  <span><span className="inline-block w-3 h-3 rounded bg-green-200 mr-1" />Tarde</span>
                  <span><span className="inline-block w-3 h-3 rounded bg-amber-200 mr-1" />Noche extra</span>
                  <span><span className="inline-block w-3 h-3 rounded bg-purple-100 mr-1" />Domingo</span>
                  <span className="w-full sm:w-auto sm:ml-auto"><span className="sm:hidden">Toca un día para ver y agregar reservas</span><span className="hidden sm:inline">Clic en día = nueva reserva · Clic en bloque = editar</span></span>
                </div>
              </>
            )}
          </div>
        )}

        {/* ── CLIENTS ── */}
        {tab === 'clients' && (
          <div className="bg-white rounded-2xl border border-slate-200 p-3 sm:p-4">
            <h2 className="font-semibold text-slate-700 mb-4">Clientes registrados</h2>
            {clients.length === 0 && <p className="text-slate-400 text-sm text-center py-8">Sin clientes.</p>}
            <div className="space-y-3">
              {clients.map(c => {
                const { used, nights, sundays, total, remaining: rawRemaining } = getClientUsage(c)
const remaining = Math.max(0, rawRemaining)
const extraBlocksCount = rawRemaining < 0 ? Math.abs(rawRemaining) : 0
const extraBlockPrice = (c as any).extra_block_price || 25
const contract = contracts.find(ct => ct.client_id === c.id && ct.status === 'active')
const today2 = new Date()
const contractMonth = contract ? (
  today2 >= new Date(contract.month1_start) && today2 <= new Date(contract.month1_end + 'T23:59:59') ? 1 :
  today2 >= new Date(contract.month2_start) && today2 <= new Date(contract.month2_end + 'T23:59:59') ? 2 :
  today2 >= new Date(contract.month3_start) && today2 <= new Date(contract.month3_end + 'T23:59:59') ? 3 : null
) : null
                const pct = Math.round((used / total) * 100)
                const end = contract ? new Date(contract.month3_end + 'T23:59:59') : getVigencyEnd(c.start_date)
                const dl = contract ? Math.max(0, Math.ceil((end.getTime() - today2.getTime()) / 86400000)) : daysLeft(c.start_date)
                const pkg = PACKAGES[c.package]
                const depStatus = DEPOSIT_STATUS[c.deposit_status]
                return (
                <ClientRow
                  key={c.id}
                  c={c}
                  contract={contract}
                  contractMonth={contractMonth}
                  used={used}
                  total={total}
                  remaining={remaining}
                  nights={nights}
                  sundays={sundays}
                  dl={dl}
                  end={end}
                  pkg={pkg}
                  depStatus={depStatus}
                  reservations={reservations}
                  contracts={contracts}
                  onRenew={() => contract && setRenewing({ client: c, contract })}
                  onFinish={() => contract && finishContract(contract)}
                  onCancelRenewal={(ct: any) => cancelRenewal(ct)}
                  onEdit={() => setEditingClient(c)}
                  onDelete={() => deleteClient(c.id)}
                />
              )
              })}
            </div>
          </div>
        )}

       {/* ── RESERVATIONS ── */}
        {tab === 'reservations' && (
          <div className="bg-white rounded-2xl border border-slate-200 p-3 sm:p-4">
            <div className="grid grid-cols-2 sm:flex items-center gap-2 sm:gap-3 mb-4 sm:flex-wrap">
              <h2 className="font-semibold text-slate-700 sm:mr-auto col-span-2">Todas las reservas</h2>
              <select value={filterYear} onChange={e => { setFilterYear(e.target.value); setFilterMonth('') }}
                className="text-sm border border-slate-200 rounded-lg px-3 py-1.5 bg-white min-w-0 w-full sm:w-auto">
                <option value="">Todos los años</option>
                {Array.from(new Set(reservations.map(r => r.date.slice(0, 4)))).sort().map(y => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
              <select value={filterMonth} onChange={e => setFilterMonth(e.target.value)}
                className="text-sm border border-slate-200 rounded-lg px-3 py-1.5 bg-white min-w-0 w-full sm:w-auto">
                <option value="">Todos los meses</option>
                {Array.from(new Set(reservations
  .filter(r => !filterYear || r.date.startsWith(filterYear))
  .map(r => r.date.slice(5, 7))
)).sort().map(m => (
                  <option key={m} value={m}>{['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'][parseInt(m)-1]}</option>
                ))}
              </select>
              <select value={filterClient} onChange={e => setFilterClient(e.target.value)}
                className="text-sm border border-slate-200 rounded-lg px-3 py-1.5 bg-white min-w-0 w-full sm:w-auto sm:max-w-[16rem] col-span-2">
                <option value="">Todos los clientes</option>
                {clients.map(c => <option key={c.id} value={c.id}>{displayName(c)}</option>)}
              </select>
              <button onClick={() => {
                const filtered = reservations.filter(r => {
                  if (filterClient && r.client_id !== filterClient) return false
                  if (filterYear && !r.date.startsWith(filterYear)) return false
                  if (filterMonth && r.date.slice(5, 7) !== filterMonth) return false
                  return true
                }).sort((a, b) => a.date.localeCompare(b.date))
                const rows = filtered.map(r => {
                  const c = clients.find(x => x.id === r.client_id)
                  const contract = contracts.find((ct: any) => ct.client_id === r.client_id && ct.status === 'active')
                  const rd = new Date(r.date + 'T12:00:00')
                  let mes = ''
                  if (contract) {
                    for (const m of [1, 2, 3]) {
                      const ms = new Date(contract[`month${m}_start`] + 'T00:00:00')
                      const me = new Date(contract[`month${m}_end`] + 'T23:59:59')
                      if (rd >= ms && rd <= me) { mes = `Mes 0${m} de 03`; break }
                    }
                  }
                  const isDom = isSunday(r.date)
                  const tipo = isDom ? 'Domingo' : r.slot === 'night' ? 'Noche extra' : 'Normal'
                  const diasSemana = ['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado']
                  return [
                    c?.name || '',
                    c?.company_name || '',
                    contract?.contract_number || '',
                    mes,
                    r.date,
                    diasSemana[rd.getDay()],
                    r.slot === 'morning' ? 'Mañana' : r.slot === 'afternoon' ? 'Tarde' : 'Noche extra',
                    tipo,
                    (r as any).charge_status || 'programado',
                  ]
                })
                const headers = ['Nombre','Empresa','Contrato','Mes de Contrato','Fecha de Reserva','Día','Turno','Tipo','Estado cobro']
                const csv = [headers, ...rows].map(row => row.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n')
                const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' })
                const url = URL.createObjectURL(blob)
                const a = document.createElement('a')
                a.href = url
                a.download = `reservas_${new Date().toISOString().slice(0,10)}.csv`
                a.click()
                URL.revokeObjectURL(url)
              }} className="text-sm border border-slate-200 rounded-lg px-3 py-1.5 hover:bg-slate-50 flex items-center justify-center gap-1 whitespace-nowrap col-span-2 justify-self-end sm:justify-self-auto">
                📊 Exportar CSV
              </button>
            </div>
            {(() => {
              const filtered = reservations.filter(r => {
  if (filterClient && r.client_id !== filterClient) return false
  if (filterYear && !r.date.startsWith(filterYear)) return false
  if (filterMonth && r.date.slice(5, 7) !== filterMonth) return false
  return true
}).sort((a, b) => a.date.localeCompare(b.date))
              if (!filtered.length) return <p className="text-slate-400 text-sm text-center py-8">Sin reservas</p>
              return (
                <div className="space-y-2">
                  {filtered.map(r => {
                    const c = clients.find(x => x.id === r.client_id)
                    const slot = SLOTS[r.slot as keyof typeof SLOTS]
                    const isDom = isSunday(r.date)
                    return (
                      <div key={r.id} className="flex items-center gap-3 p-2.5 rounded-xl bg-slate-50">
                        <span className={`w-2 h-2 rounded-full flex-shrink-0 ${r.slot === 'morning' ? 'bg-blue-400' : r.slot === 'afternoon' ? 'bg-green-400' : 'bg-amber-400'}`} />
                        <div className="flex-1 min-w-0 text-sm">
                          <span className="font-medium block sm:inline truncate">{c ? displayName(c) : '?'}</span>
                          <span className="text-slate-400"><span className="hidden sm:inline"> · </span>{new Date(r.date + 'T12:00:00').toLocaleDateString('es-SV', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })} · {slot.label}</span>
                          {(() => {
  const contract = contracts.find((ct: any) => ct.client_id === r.client_id && ct.status === 'active')
  if (!contract) return null
  const rd = new Date(r.date + 'T12:00:00')
  for (const m of [1, 2, 3]) {
    const ms = new Date(contract[`month${m}_start`] + 'T00:00:00')
    const me = new Date(contract[`month${m}_end`] + 'T23:59:59')
    if (rd >= ms && rd <= me) {
      const colors = ['bg-blue-50 text-blue-600', 'bg-green-50 text-green-600', 'bg-purple-50 text-purple-600']
      return <span className={`ml-1 text-xs px-1.5 py-0.5 rounded font-medium ${colors[m-1]}`}>0{m}/3</span>
    }
  }
  return null
})()}
                          {isDom && <span className="ml-1 text-xs text-purple-600">· dom</span>}
                          {r.slot === 'night' && !isDom && <span className="ml-2 text-xs bg-amber-50 text-amber-600 px-1.5 py-0.5 rounded">noche</span>}
                        </div>
                        <button onClick={() => setEditingRes(r)} aria-label="Editar reserva" className="text-xs text-slate-400 hover:text-blue-500 w-9 h-9 -mr-1 flex items-center justify-center rounded-lg flex-shrink-0">✎</button>
                      </div>
                    )
                  })}
                </div>
              )
            })()}
          </div>
        )}

        {/* ── BILLING ── */}
        {tab === 'billing' && (
          <div className="space-y-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-3 sm:p-4">
              <div className="flex items-center gap-3 flex-wrap">
                <div className="min-w-0">
                  <h2 className="font-semibold text-slate-700">Facturación del mes en curso</h2>
                  <p className="text-xs text-slate-400 mt-0.5">Basado en reservas activas · IVA 13%</p>
                </div>
               <div className="grid grid-cols-2 sm:flex gap-2 sm:flex-wrap w-full sm:w-auto sm:ml-auto">
                  <select value={billingClient} onChange={e => setBillingClient(e.target.value)}
                    className="text-sm border border-slate-200 rounded-lg px-3 py-1.5 bg-white min-w-0 w-full sm:w-auto sm:max-w-[16rem] col-span-2">
                    <option value="">Todos los clientes</option>
                    {clients.map(c => <option key={c.id} value={c.id}>{displayName(c)}</option>)}
                  </select>
                  <select value={billingVigency} onChange={e => setBillingVigency(e.target.value)}
                    className="text-sm border border-slate-200 rounded-lg px-3 py-1.5 bg-white min-w-0 w-full sm:w-auto">
                    <option value="">Toda vigencia</option>
                    <option value="active">Vigencia activa</option>
                    <option value="expired">Vigencia vencida</option>
                  </select>
                 <button onClick={() => {
                const rows = billingClients.map(c => {
                  const contract = contracts.find((ct: any) => ct.client_id === c.id && ct.status === 'active')
                  const today3 = new Date()
                  const currentMonth = contract ? (
                    today3 >= new Date(contract.month1_start) && today3 <= new Date(contract.month1_end + 'T23:59:59') ? 1 :
                    today3 >= new Date(contract.month2_start) && today3 <= new Date(contract.month2_end + 'T23:59:59') ? 2 :
                    today3 >= new Date(contract.month3_start) && today3 <= new Date(contract.month3_end + 'T23:59:59') ? 3 : 1
                  ) : 1
                  const selectedMonth = selectedContractMonth[c.id] || currentMonth
                  const b = getClientBilling(c, selectedMonth)
                  const pkg = PACKAGES[c.package]
                  const selectedMonthStart = contract ? contract[`month${selectedMonth}_start`] : null
                  const selectedMonthEnd = contract ? contract[`month${selectedMonth}_end`] : null
                  const billingMonth = billingMonths.find(bm => bm.client_id === c.id && bm.month_start === selectedMonthStart) || getCurrentBillingMonth(c)
                  const pkgStatus = billingMonth?.package_status || 'pendiente'
                  const mesContrato = `Mes 0${selectedMonth} de 03`
                  const periodo = selectedMonthStart && selectedMonthEnd
                    ? `${selectedMonthStart} → ${selectedMonthEnd}`
                    : ''
                  return [
                    c.name || '',
                    c.company_name || '',
                    contract?.contract_number || '',
                    mesContrato,
                    periodo,
                    pkg.label,
                    pkgStatus,
                    b.baseNeto.toFixed(2),
                    b.baseIva.toFixed(2),
                    b.nights,
                    b.nightNeto.toFixed(2),
                    b.sundays,
                    b.sundayNeto.toFixed(2),
                    b.extraBlocks,
                    b.extraBlockNeto.toFixed(2),
                    b.totalNeto.toFixed(2),
                    b.totalIva.toFixed(2),
                    b.totalConIva.toFixed(2),
                  ]
                })
                const headers = ['Nombre','Empresa','Contrato','Mes de Contrato','Periodo','Paquete','Estado Paquete','Neto Base','IVA Base','Noches Extra','Neto Noches','Domingos','Neto Domingos','Bloques Extra','Neto Extras','Total Neto','IVA Total','Total con IVA']
                const csv = [headers, ...rows].map(row => row.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n')
                const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' })
                const url = URL.createObjectURL(blob)
                const a = document.createElement('a')
                a.href = url
                a.download = `facturacion_${new Date().toISOString().slice(0,10)}.csv`
                a.click()
                URL.revokeObjectURL(url)
              }} className="text-sm border border-slate-200 rounded-lg px-3 py-1.5 hover:bg-slate-50 flex items-center justify-center gap-1 whitespace-nowrap">
                📊 Exportar CSV
              </button>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3 mt-4">
                <div className="bg-slate-50 rounded-xl p-3 min-w-0">
                  <div className="text-xs text-slate-400 mb-1">Total neto</div>
                  <div className="text-lg sm:text-2xl font-semibold text-slate-700 truncate">{fmt$(totalNetoMes)}</div>
                </div>
                <div className="bg-slate-50 rounded-xl p-3 min-w-0">
                  <div className="text-xs text-slate-400 mb-1">IVA (13%)</div>
                  <div className="text-lg sm:text-2xl font-semibold text-slate-500 truncate">{fmt$(totalIvaMes)}</div>
                </div>
                <div className="bg-blue-600 rounded-xl p-3 min-w-0 col-span-2 sm:col-span-1 flex sm:block items-center justify-between">
                  <div className="text-xs text-blue-200 sm:mb-1">Total con IVA</div>
                  <div className="text-xl sm:text-2xl font-semibold text-white truncate">{fmt$(totalConIvaMes)}</div>
                </div>
              </div>
            </div>

            {billingClients.map(c => {
              const contract = contracts.find(ct => ct.client_id === c.id && ct.status === 'active')
const today3 = new Date()
const currentMonth = contract ? (
  today3 >= new Date(contract.month1_start) && today3 <= new Date(contract.month1_end + 'T23:59:59') ? 1 :
  today3 >= new Date(contract.month2_start) && today3 <= new Date(contract.month2_end + 'T23:59:59') ? 2 :
  today3 >= new Date(contract.month3_start) && today3 <= new Date(contract.month3_end + 'T23:59:59') ? 3 : 1
) : 1
const selectedMonth = selectedContractMonth[c.id] || currentMonth
const b = getClientBilling(c, selectedMonth)
const pkg = PACKAGES[c.package]
const dl = daysLeft(c.start_date)
const end = getVigencyEnd(c.start_date)
const depStatus = DEPOSIT_STATUS[c.deposit_status]
const selectedMonthStart = contract 
  ? contract[`month${selectedMonth}_start`] 
  : null

const billingMonth = billingMonths.find(b => 
  b.client_id === c.id && b.month_start === selectedMonthStart
) || getCurrentBillingMonth(c)

const pkgStatus = billingMonth?.package_status || 'pendiente'
const extraRes = getExtraReservations(c).filter(r => {
  if (!contract) return true
  const rd = new Date(r.date + 'T12:00:00')
  const mStart = new Date(contract[`month${selectedMonth}_start`] + 'T00:00:00')
  const mEnd = new Date(contract[`month${selectedMonth}_end`] + 'T23:59:59')
  return rd >= mStart && rd <= mEnd
}).slice(pkg.nightBlocks)
const pendingExtras = extraRes.filter(r => r.chargeStatus === 'por_cobrar').length

              return (
                <div key={c.id} className="bg-white rounded-2xl border border-slate-200 p-3 sm:p-4">
                  <div className="flex flex-wrap sm:flex-nowrap items-start gap-3 mb-4">
                    <div className="w-10 h-10 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center text-sm font-semibold flex-shrink-0">
                      {displayName(c).split(' ').map((x: string) => x[0]).slice(0, 2).join('')}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="font-semibold text-sm break-words">{displayName(c)}</div>
{c.company_name && <div className="text-xs text-slate-400">{c.name}</div>}
{contract && <div className="text-xs text-slate-500 font-medium">{contract.contract_number}</div>}
{contract && (
  <div className="flex flex-wrap gap-1 mt-1.5">
    {[1,2,3].map(m => {
      const mStart = new Date(contract[`month${m}_start`] + 'T00:00:00')
      const mEnd = new Date(contract[`month${m}_end`] + 'T23:59:59')
      const isCurrentM = new Date() >= mStart && new Date() <= mEnd
      const isSelected = (selectedContractMonth[c.id] || currentMonth) === m
      return (
        <button key={m} onClick={() => setSelectedContractMonth(prev => ({ ...prev, [c.id]: m }))}
          className={`text-xs px-2.5 py-1 rounded-full border transition-all whitespace-nowrap ${isSelected ? 'bg-blue-600 text-white border-blue-600' : 'border-slate-200 text-slate-500 hover:border-blue-300'}`}>
          Mes {m}/3 {isCurrentM ? '●' : ''}
        </button>
      )
    })}
  </div>
)}
<div className="text-xs text-slate-400 mt-1">
  {contract ? `${new Date(contract[`month${selectedContractMonth[c.id] || currentMonth}_start`] + 'T12:00:00').toLocaleDateString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric' })} → ${new Date(contract[`month${selectedContractMonth[c.id] || currentMonth}_end`] + 'T12:00:00').toLocaleDateString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric' })}` : `Vigencia hasta ${end.toLocaleDateString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric' })} · ${dl}d restantes`}
</div>
                    </div>
                    <div className="w-full sm:w-auto sm:ml-auto flex sm:flex-col items-center sm:items-end justify-between gap-2 border-t border-slate-100 pt-3 sm:border-0 sm:pt-0">
  <div className="sm:order-2 sm:text-right">
    <div className="text-xs text-slate-400">Total con IVA</div>
    <div className="text-xl font-semibold text-blue-600 whitespace-nowrap">{fmt$(b.totalConIva)}</div>
  </div>
  <button onClick={() => printClientBilling(c)} className="sm:order-1 text-xs border border-slate-200 rounded-lg px-3 py-2 sm:py-1.5 hover:bg-slate-50 flex items-center gap-1 whitespace-nowrap">
    🖨️ Imprimir / PDF
  </button>
</div>
                  </div>

                  {/* Desglose */}
                  <div className="border border-slate-100 rounded-xl overflow-hidden mb-3">
                    <BillHeader />

                    {/* Paquete con estado de pago */}
                    <BillLine label={`Paquete ${pkg.label}`} sub={`${pkg.dayBlocks} día + ${pkg.nightBlocks} noche/domingo`} neto={b.baseNeto} iva={b.baseIva}>
                      <button onClick={() => togglePackageStatus(c, selectedMonth)}
                        className={`mt-1.5 text-xs px-2.5 py-1 rounded-full font-medium cursor-pointer transition-all ${pkgStatus === 'pagado' ? 'bg-green-50 text-green-600 hover:bg-green-100' : 'bg-amber-50 text-amber-600 hover:bg-amber-100'}`}>
                        {pkgStatus === 'pagado' ? '✓ Pagado' : '⏳ Pendiente'} · cambiar
                      </button>
                    </BillLine>

                    {/* Noches extra con estado individual */}
                    {b.nightNeto > 0 && (
                      <BillLine label="Noches extra" sub={`${extraRes.filter(r => r.slot === 'night' && !isSunday(r.date)).length} × ${fmt$(c.night_price)}`} neto={b.nightNeto} iva={b.nightIva}
                        details={extraRes.filter(r => r.slot === 'night' && !isSunday(r.date)).map(r => (
                          <ChargeRow key={r.id} date={r.date} value={r.chargeStatus} onChange={v => markChargeStatus(r.id, v)} />
                        ))} />
                    )}

                    {/* Domingos con estado individual */}
                    {b.sundayNeto > 0 && (
                      <BillLine label="Domingos" sub={`${extraRes.filter(r => isSunday(r.date)).length} × ${fmt$(c.sunday_price || 25)}`} neto={b.sundayNeto} iva={b.sundayIva}
                        details={extraRes.filter(r => isSunday(r.date)).map(r => (
                          <ChargeRow key={r.id} date={r.date} value={r.chargeStatus} onChange={v => markChargeStatus(r.id, v)} />
                        ))} />
                    )}

                    {/* Bloques extra */}
                    {b.extraBlocks > 0 && (
                      <BillLine label="Bloques extra" sub={`${b.extraBlocks} × ${fmt$(b.extraBlockPrice)}`} neto={b.extraBlockNeto} iva={b.extraBlockIva}
                        details={billingReservations(c.id).filter(r => {
                          if (!countsAgainstQuota(r.date, r.slot)) return false
                          if (!contract) return true
                          const rd = new Date(quotaDate(r) + 'T12:00:00')
                          const mStart = new Date(contract[`month${selectedMonth}_start`] + 'T00:00:00')
                          const mEnd = new Date(contract[`month${selectedMonth}_end`] + 'T23:59:59')
                          return rd >= mStart && rd <= mEnd
                        }).slice(PACKAGES[c.package].dayBlocks).map(r => (
                          <ChargeRow key={r.id} date={r.date} value={(r as any).charge_status || 'programado'} onChange={v => markChargeStatus(r.id, v)} />
                        ))} />
                    )}

                    {/* Botón marcar todos */}
                    {pendingExtras > 0 && (
                      <div className="px-3 py-2 bg-orange-50 border-b border-slate-50 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-orange-600">{pendingExtras} extra{pendingExtras > 1 ? 's' : ''} por cobrar</span>
                        <button onClick={() => markAllExtras(c, 'cobrado')}
                          className="text-xs bg-orange-500 text-white px-3 py-1.5 rounded-lg hover:bg-orange-600 transition-colors">
                          Marcar todos como cobrados
                        </button>
                      </div>
                    )}

                    {/* Total */}
                    <BillLine total label="Total" neto={b.totalNeto} iva={b.totalIva} />
                  </div>

                  {/* Depósito */}
                  {c.deposit_amount > 0 && (
                    <div className={`flex items-center gap-3 px-3 py-2.5 rounded-xl border text-sm ${
                      c.deposit_status === 'pagado' ? 'border-green-100 bg-green-50' :
                      c.deposit_status === 'devuelto' ? 'border-blue-100 bg-blue-50' :
                      c.deposit_status === 'retenido' ? 'border-red-100 bg-red-50' :
                      'border-amber-100 bg-amber-50'
                    }`}>
                      <span className="text-lg">🔒</span>
                      <div className="flex-1 min-w-0">
                        <span className="font-medium">Depósito de garantía</span>
                        <span className="text-xs text-slate-500 block">
                          {c.deposit_date ? `Registrado el ${new Date(c.deposit_date + 'T12:00:00').toLocaleDateString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric' })}` : 'Sin fecha registrada'}
                        </span>
                      </div>
                      <div className="text-right flex-shrink-0">
                        <div className="font-semibold whitespace-nowrap">{fmt$(c.deposit_amount)}</div>
                        <span className={`text-xs font-medium ${depStatus.color} px-2 py-0.5 rounded-full`}>{depStatus.label}</span>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {showNewClient && <NewClientModal onClose={() => setShowNewClient(false)} onSave={async (data) => {
        const res = await fetch('/api/clients/create', { method: 'POST', headers: authHeaders(), body: JSON.stringify(data) })
        const json = await res.json()
        if (!res.ok) { setAlert({ type: 'err', msg: json.error }); return }
        setAlert({ type: 'ok', msg: `✅ Cliente "${displayName(json)}" registrado.` })
        setShowNewClient(false); loadData()
      }} />}

      {renewing && <RenewContractModal client={renewing.client} contract={renewing.contract}
        onClose={() => setRenewing(null)}
        onSave={async (pkg, start) => { if (await renewContract(renewing.contract, pkg, start)) setRenewing(null) }} />}
      {editingClient && <EditClientModal client={editingClient} onClose={() => setEditingClient(null)} onSave={async (data) => {
        const res = await fetch('/api/clients/create', { method: 'PATCH', headers: authHeaders(), body: JSON.stringify({ id: editingClient.id, ...data }) })
        const json = await res.json()
        if (!res.ok) { setAlert({ type: 'err', msg: json.error }); return }
        setAlert({ type: 'ok', msg: `✅ Cliente actualizado.` })
        setEditingClient(null); loadData()
      }} />}
{editingRes && <EditReservationModal
  reservation={editingRes}
  clients={clients}
  onClose={() => setEditingRes(null)}
  onSave={async (date, slot) => {
    const isPast = new Date(editingRes.date + 'T23:59:00') < new Date()
    if (isPast) {
      if (!confirm('⚠️ Esta reserva es del pasado. ¿Estás seguro de modificarla?')) return
    }
    await editReservation(editingRes.id, date, slot)
    setAlert({ type: 'ok', msg: `✅ Reserva actualizada.` })
    setEditingRes(null)
    loadData()
  }}
  onDelete={async () => {
    const isPast = new Date(editingRes.date + 'T23:59:00') < new Date()
    await deleteReservation(editingRes.id, isPast)
    setEditingRes(null)
  }}
/>}
      {showNewRes !== null && <NewReservationModal
        clients={clients}
        reservations={reservations}
        contracts={contracts}
        defaultDate={showNewRes.date}
        defaultSlot={showNewRes.slot}
        onClose={() => setShowNewRes(null)}
        onSave={async (data) => {
          const res = await fetch('/api/reservations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
          const json = await res.json()
          if (!res.ok) { setAlert({ type: 'err', msg: json.error }); setShowNewRes(null); return }
          setAlert({ type: 'ok', msg: `Reserva confirmada: ${new Date(json.date + 'T12:00:00').toLocaleDateString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric' })} · ${SLOTS[json.slot as keyof typeof SLOTS].label}` })
          setShowNewRes(null); loadData()
        }} />}
    </div>
  )
}
function ChargeRow({ date, value, onChange }: { date: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="text-slate-400 min-w-0 truncate">{new Date(date + 'T12:00:00').toLocaleDateString('es-SV', { weekday: 'short', day: '2-digit', month: '2-digit' })}</span>
      <span className="flex-1" />
      <select value={value} onChange={e => onChange(e.target.value)}
        className="text-xs border border-slate-200 rounded-lg px-2 py-1 bg-white cursor-pointer flex-shrink-0">
        <option value="programado">🔒 Programado</option>
        <option value="por_cobrar">⏳ Por cobrar</option>
        <option value="cobrado">✓ Cobrado</option>
      </select>
    </div>
  )
}
function ClientRow({ c, contract, contractMonth, used, total, remaining, nights, sundays, dl, end, pkg, depStatus, reservations, contracts, onRenew, onFinish, onCancelRenewal, onEdit, onDelete }: any) {
  const [expanded, setExpanded] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const pct = Math.round((used / total) * 100)

  // Estado de renovación del contrato vigente
  const clientContracts = (contracts || [])
    .filter((ct: any) => ct.client_id === c.id)
    .sort((a: any, b: any) => b.month1_start.localeCompare(a.month1_start))
  const renewal = contract ? clientContracts.find((ct: any) => ct.previous_contract_id === contract.id && ct.status !== 'cancelled') : null
  const daysToEnd = contract ? daysUntil(contract.month3_end) : null
  const isExpired = !!contract && !renewal && daysToEnd !== null && daysToEnd < 0
  const isExpiring = !!contract && !renewal && daysToEnd !== null && daysToEnd >= 0 && daysToEnd <= RENEWAL_WINDOW_DAYS
  const canRenew = isExpired || isExpiring

  return (
    <div className="rounded-xl border border-slate-100 hover:border-slate-200">
      <div className="flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-2 p-3">
        <div className="w-10 h-10 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center text-sm font-semibold flex-shrink-0">
          {displayName(c).split(' ').map((x: string) => x[0]).slice(0, 2).join('')}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-medium text-sm break-words min-w-0">{displayName(c)}</span>
            {c.company_name && <span className="text-xs text-slate-400">({c.name})</span>}
            <span className="text-xs bg-blue-50 text-blue-600 px-2 py-0.5 rounded-full">{pkg.label}</span>
            {contract && <span className="text-xs bg-slate-100 text-slate-500 px-2 py-0.5 rounded-full">{contract.contract_number}</span>}
            {contractMonth && <span className="text-xs bg-purple-50 text-purple-600 px-2 py-0.5 rounded-full">Mes {contractMonth}/3</span>}
            {isExpiring && <span className="text-xs bg-amber-50 text-amber-600 px-2 py-0.5 rounded-full">⚠️ Por vencer · {daysToEnd}d</span>}
            {isExpired && <span className="text-xs bg-red-50 text-red-600 px-2 py-0.5 rounded-full">Vencido</span>}
            {renewal && <span className="text-xs bg-green-50 text-green-600 px-2 py-0.5 rounded-full">✓ Renovado · {renewal.contract_number} desde {fmtShort(renewal.month1_start)}</span>}
            {canRenew && contract.renewal_request === 'no_renovar' && <span className="text-xs bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full">Cliente no renovará</span>}
          </div>
          <div className="text-xs text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>Vence {end.toLocaleDateString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric' })}</span>
            {c.deposit_amount > 0 && <span className={`px-1.5 py-0.5 rounded text-xs font-medium ${depStatus.color}`}>Depósito {fmt$(c.deposit_amount)} · {depStatus.label}</span>}
          </div>
          <div className="mt-1.5 h-1.5 bg-slate-100 rounded-full overflow-hidden">
            <div className={`h-full rounded-full ${pct >= 100 ? 'bg-red-400' : pct >= 75 ? 'bg-amber-400' : 'bg-blue-400'}`} style={{ width: `${Math.min(pct, 100)}%` }} />
          </div>
        </div>
        <div className="w-full sm:w-auto flex sm:flex-col items-center sm:items-end justify-between gap-1 flex-shrink-0 pl-[52px] sm:pl-0">
          <span className={`text-xs font-semibold px-2 py-1 rounded-lg whitespace-nowrap ${remaining === 0 ? 'bg-red-50 text-red-600' : remaining <= 1 ? 'bg-amber-50 text-amber-600' : 'bg-green-50 text-green-600'}`}>
            {remaining} disp.
          </span>
          <div className="flex gap-1 sm:gap-2 items-center">
            {canRenew && <button onClick={onRenew} className="text-xs text-green-600 hover:text-green-700 font-medium px-1.5 py-1.5">renovar</button>}
            {canRenew && <button onClick={onFinish} className="text-xs text-slate-500 hover:text-slate-700 px-1.5 py-1.5">finalizar</button>}
            {renewal && renewal.status === 'upcoming' && <button onClick={() => onCancelRenewal(renewal)} className="text-xs text-slate-400 hover:text-red-400 px-1.5 py-1.5">anular renovación</button>}
            {contract && (
              <button onClick={() => setExpanded(e => !e)} className="text-xs text-purple-500 hover:text-purple-600 px-1.5 py-1.5">
                {expanded ? 'ocultar' : 'ver meses'}
              </button>
            )}
            {clientContracts.length > 0 && (
              <button onClick={() => setShowHistory(h => !h)} className="text-xs text-slate-500 hover:text-slate-700 px-1.5 py-1.5">
                {showHistory ? 'ocultar historial' : `historial (${clientContracts.length})`}
              </button>
            )}
            <button onClick={onEdit} className="text-xs text-blue-500 hover:text-blue-600 px-1.5 py-1.5">editar</button>
            <button onClick={onDelete} className="text-xs text-slate-400 hover:text-red-400 px-1.5 py-1.5">eliminar</button>
          </div>
        </div>
      </div>

      {expanded && contract && (
        <div className="border-t border-slate-100 px-3 pb-3 pt-2 space-y-2">
          {[1, 2, 3].map(m => {
            const mStart = new Date(contract[`month${m}_start`] + 'T00:00:00')
            const mEnd = new Date(contract[`month${m}_end`] + 'T23:59:59')
            const isCurrentM = new Date() >= mStart && new Date() <= mEnd
            const monthRes = reservations.filter((r: any) => {
              if (r.client_id !== c.id) return false
              const rd = new Date(quotaDate(r) + 'T12:00:00')
              return rd >= mStart && rd <= mEnd
            })
            // Turnos adelantados: tomados en este mes pero descontados del siguiente, y los recibidos del anterior
            const advancedOut = reservations.filter((r: any) => {
              if (r.client_id !== c.id || !r.advance_month_start) return false
              const rd = new Date(r.date + 'T12:00:00')
              return rd >= mStart && rd <= mEnd
            }).length
            const advancedIn = monthRes.filter((r: any) => r.advance_month_start).length
            const monthUsed = monthRes.filter((r: any) => countsAgainstQuota(r.date, r.slot)).length
            const monthNights = monthRes.filter((r: any) => r.slot === 'night' && !isSunday(r.date)).length
            const monthSundays = monthRes.filter((r: any) => isSunday(r.date)).length
            const monthExtras = Math.max(0, monthUsed - total)
            const monthRemaining = Math.max(0, total - monthUsed)
            const monthPct = Math.round((Math.min(monthUsed, total) / total) * 100)
            return (
              <div key={m} className={`rounded-xl p-3 ${isCurrentM ? 'bg-blue-50 border border-blue-100' : 'bg-slate-50 border border-slate-100'}`}>
                <div className="flex items-center gap-2 mb-2 flex-wrap">
                  <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${isCurrentM ? 'bg-blue-600 text-white' : 'bg-slate-200 text-slate-600'}`}>Mes {m}/3</span>
                  {isCurrentM && <span className="text-xs text-blue-500">● Mes actual</span>}
                  <span className="text-xs text-slate-400 ml-auto">
                    {new Date(contract[`month${m}_start`] + 'T12:00:00').toLocaleDateString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric' })} → {new Date(contract[`month${m}_end`] + 'T12:00:00').toLocaleDateString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric' })}
                  </span>
                </div>
                <div className="flex gap-x-3 gap-y-1 text-xs text-slate-500 flex-wrap">
                  <span>{Math.min(monthUsed, total)}/{total} bloques</span>
                  {monthNights > 0 && <span>· {monthNights} noches</span>}
                  {monthSundays > 0 && <span>· {monthSundays} domingos</span>}
                  {monthExtras > 0 && <span className="text-orange-500">· {monthExtras} extra{monthExtras > 1 ? 's' : ''}</span>}
                  {advancedOut > 0 && <span className="text-purple-500">· +{advancedOut} tomado{advancedOut > 1 ? 's' : ''} {m < 3 ? `del mes ${m + 1}` : 'de la renovación'}</span>}
                  {advancedIn > 0 && <span className="text-purple-500">· {advancedIn} usado{advancedIn > 1 ? 's' : ''} por adelantado</span>}
                  <span className={`ml-auto font-semibold ${monthRemaining === 0 ? 'text-red-500' : monthRemaining <= 1 ? 'text-amber-500' : 'text-green-600'}`}>{monthRemaining} disp.</span>
                </div>
                <div className="mt-1.5 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                  <div className={`h-full rounded-full ${monthPct >= 100 ? 'bg-red-400' : monthPct >= 75 ? 'bg-amber-400' : 'bg-blue-400'}`} style={{ width: `${monthPct}%` }} />
                </div>
              </div>
            )
          })}
        </div>
      )}

      {showHistory && (
        <div className="border-t border-slate-100 px-3 pb-3 pt-2 space-y-2">
          <div className="text-xs font-semibold text-slate-500">Historial de contratos</div>
          {clientContracts.map((ct: any) => {
            const st = CONTRACT_STATUS[ct.status] || { label: ct.status, color: 'bg-slate-100 text-slate-500' }
            const ctRes = reservations.filter((r: any) => r.client_id === c.id && r.date >= ct.month1_start && r.date <= ct.month3_end)
            const ctDay = ctRes.filter((r: any) => countsAgainstQuota(r.date, r.slot)).length
            const ctNightSun = ctRes.length - ctDay
            const ctPkg = PACKAGES[ct.package as Package]
            return (
              <div key={ct.id} className="rounded-xl p-3 bg-slate-50 border border-slate-100">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium text-slate-700">{ct.contract_number}</span>
                  <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${st.color}`}>{st.label}</span>
                  {ctPkg && <span className="text-xs text-slate-500">{ctPkg.label}</span>}
                  <span className="text-xs text-slate-400 ml-auto">{fmtShort(ct.month1_start)} → {fmtShort(ct.month3_end)}</span>
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  {ctDay} bloques de día{ctNightSun > 0 ? ` · ${ctNightSun} noche/domingo` : ''}
                  {ct.renewal_request === 'no_renovar' && ' · el cliente indicó que no renovaría'}
                  {ct.finished_at && ` · cerrado el ${fmtShort(ct.finished_at)}`}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function RenewContractModal({ client, contract, onClose, onSave }: { client: Client; contract: any; onClose: () => void; onSave: (pkg: string, start: string) => Promise<void> }) {
  const defaultStart = (() => {
    const d = new Date(contract.month3_end + 'T12:00:00'); d.setDate(d.getDate() + 1)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })()
  const [pkg, setPkg] = useState<string>(contract.package || client.package)
  const [start, setStart] = useState(defaultStart)
  const [saving, setSaving] = useState(false)
  const newDeposit = PACKAGES[pkg as Package].price * 0.5
  const depositDiff = newDeposit - (client.deposit_amount || 0)
  return (
    <Modal title={`Renovar ${contract.contract_number}`} onClose={onClose}>
      <div className="space-y-3 text-sm">
        <p className="text-slate-500 text-xs">Se crea el contrato <strong>{renewalContractNumber(contract.contract_number)}</strong> por 3 meses. El contrato actual queda en el historial con sus reservas.</p>
        <div>
          <label className="text-xs text-slate-500 mb-1 block">Paquete</label>
          <select value={pkg} onChange={e => setPkg(e.target.value)} className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm bg-white">
            {(Object.keys(PACKAGES) as Package[]).map(k => (
              <option key={k} value={k}>{PACKAGES[k].label} · {fmt$(PACKAGES[k].price)}+IVA</option>
            ))}
          </select>
        </div>
        <div>
          <label className="text-xs text-slate-500 mb-1 block">Fecha de inicio</label>
          <input type="date" value={start} onChange={e => setStart(e.target.value)} className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm" />
          {start !== defaultStart && <p className="text-xs text-amber-600 mt-1">El día siguiente al vencimiento es el {fmtShort(defaultStart)}.</p>}
        </div>
        {Math.abs(depositDiff) >= 0.01 && client.deposit_amount > 0 && (
          <p className={`text-xs rounded-lg p-2 ${depositDiff > 0 ? 'bg-amber-50 text-amber-700' : 'bg-blue-50 text-blue-700'}`}>
            Depósito actual {fmt$(client.deposit_amount)} · el del paquete {PACKAGES[pkg as Package].label} es {fmt$(newDeposit)}.
            {depositDiff > 0 ? ` Hay que cobrar ${fmt$(depositDiff)} de diferencia.` : ` Hay que devolver ${fmt$(-depositDiff)}.`} Actualiza el monto en &quot;editar&quot;.
          </p>
        )}
        <button disabled={saving} onClick={async () => { setSaving(true); await onSave(pkg, start); setSaving(false) }}
          className="w-full bg-green-600 text-white rounded-xl py-2.5 font-medium hover:bg-green-700 disabled:opacity-50">
          {saving ? 'Guardando…' : 'Registrar renovación'}
        </button>
      </div>
    </Modal>
  )
}

function NewClientModal({ onClose, onSave }: { onClose: () => void; onSave: (d: object) => void }) {
  const today = fmtDate(new Date())
  const [form, setForm] = useState({
    name: '', company_name: '', contact: '', password: '', package: 'basic',
    start_date: today, night_price: 25, sunday_price: 25, extra_block_price: 25,
    deposit_amount: 0, deposit_status: 'pendiente', deposit_date: today,
  })
  const set = (k: string, v: string | number) => setForm(f => ({ ...f, [k]: v }))
  const [copied, setCopied] = useState(false)

  function generatePassword() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'
    const pwd = Array.from({ length: 10 }, () => chars[Math.floor(Math.random() * chars.length)]).join('')
    set('password', pwd); setCopied(false)
  }
  function copyPassword() {
    navigator.clipboard.writeText(form.password)
    setCopied(true); setTimeout(() => setCopied(false), 2000)
  }

  const suggestedDeposit = PACKAGES[form.package as keyof typeof PACKAGES].price * 0.5

  return (
    <Modal title="Registrar nuevo cliente" onClose={onClose}>
      <label className="text-xs text-slate-500">Nombre de contacto</label>
      <input className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mb-3 mt-1" value={form.name} onChange={e => set('name', e.target.value)} placeholder="Ej. Pepito Reyes" />
      <label className="text-xs text-slate-500">Nombre fiscal / empresa <span className="text-slate-300">(opcional)</span></label>
      <input className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mb-3 mt-1" value={form.company_name} onChange={e => set('company_name', e.target.value)} placeholder="Ej. Pepitos Asociados S.A. de C.V." />
      <label className="text-xs text-slate-500">Correo electrónico</label>
      <input type="email" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mb-3 mt-1" value={form.contact} onChange={e => set('contact', e.target.value)} placeholder="correo@ejemplo.com" />
      <label className="text-xs text-slate-500">Contraseña de acceso al portal</label>
      <div className="flex flex-wrap gap-2 mt-1 mb-1">
        <input type="text" className="flex-1 min-w-0 basis-full sm:basis-0 border border-slate-200 rounded-lg px-3 py-2 text-sm font-mono" value={form.password} onChange={e => set('password', e.target.value)} placeholder="Escribe o genera una" />
        <button onClick={generatePassword} className="flex-1 sm:flex-none px-3 py-2 text-xs border border-slate-200 rounded-lg hover:bg-slate-50">Generar</button>
        {form.password && <button onClick={copyPassword} className={`flex-1 sm:flex-none px-3 py-2 text-xs rounded-lg border ${copied ? 'bg-green-50 text-green-600 border-green-200' : 'border-slate-200 hover:bg-slate-50'}`}>{copied ? '✓ Copiado' : 'Copiar'}</button>}
      </div>
      <p className="text-xs text-slate-400 mb-3">Comparte este correo y contraseña con el cliente.</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
  <div className="min-w-0">
    <label className="text-xs text-slate-500">Paquete</label>
    <select className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1 bg-white" value={form.package} onChange={e => set('package', e.target.value)}>
      <option value="elite">👑 Élite — 15 día + 7 noche/domingo</option>
      <option value="premium">🥇 Premium — 12 día + 5 noche/domingo</option>
      <option value="basic">🥈 Básico — 9 día + 3 noche/domingo</option>
      <option value="lite">🥉 Lite — 5 día</option>
    </select>
  </div>
  <div>
    <label className="text-xs text-slate-500">Inicio vigencia</label>
    <input type="date" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1" value={form.start_date} onChange={e => set('start_date', e.target.value)} />
  </div>
</div>
      <p className="text-xs text-slate-500 mb-1">Precios de turnos extra</p>
      <div className="grid grid-cols-3 gap-2 sm:gap-3 mb-3">
  <div className="min-w-0">
    <label className="text-xs text-slate-400">Noche ($)</label>
    <input type="number" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1" value={form.night_price} onChange={e => set('night_price', parseFloat(e.target.value))} />
  </div>
  <div>
    <label className="text-xs text-slate-400">Domingo ($)</label>
    <input type="number" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1" value={form.sunday_price} onChange={e => set('sunday_price', parseFloat(e.target.value))} />
  </div>
  <div>
    <label className="text-xs text-slate-400">Bloque ($)</label>
    <input type="number" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1" value={form.extra_block_price} onChange={e => set('extra_block_price', parseFloat(e.target.value))} />
  </div>
</div>
      <div className="border border-slate-100 rounded-xl p-3 mb-4 bg-slate-50">
        <p className="text-xs font-medium text-slate-600 mb-2">🔒 Depósito de garantía</p>
        <p className="text-xs text-slate-400 mb-3">50% del paquete sugerido: <strong>{fmt$(suggestedDeposit)}</strong></p>
        <div className="grid grid-cols-2 gap-3 mb-2">
          <div className="min-w-0">
            <label className="text-xs text-slate-500">Monto ($)</label>
            <input type="number" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1 bg-white" value={form.deposit_amount} onChange={e => set('deposit_amount', parseFloat(e.target.value))} />
          </div>
          <div>
            <label className="text-xs text-slate-500">Estado</label>
            <select className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1 bg-white" value={form.deposit_status} onChange={e => set('deposit_status', e.target.value)}>
              <option value="pendiente">🟡 Pendiente</option>
              <option value="pagado">🟢 Pagado</option>
              <option value="devuelto">🔵 Devuelto</option>
              <option value="retenido">🔴 Retenido</option>
            </select>
          </div>
        </div>
        <div>
          <label className="text-xs text-slate-500">Fecha de pago del depósito</label>
          <input type="date" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1 bg-white" value={form.deposit_date} onChange={e => set('deposit_date', e.target.value)} />
        </div>
      </div>
      <div className="flex gap-2 justify-end">
        <button onClick={onClose} className="flex-1 sm:flex-none px-4 py-2.5 sm:py-2 text-sm rounded-lg border border-slate-200 sm:border-0 hover:bg-slate-100">Cancelar</button>
        <button onClick={() => onSave(form)} className="flex-1 sm:flex-none px-4 py-2.5 sm:py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700">Registrar</button>
      </div>
    </Modal>
  )
}

function EditClientModal({ client, onClose, onSave }: { client: Client; onClose: () => void; onSave: (d: object) => void }) {
  const [form, setForm] = useState({
    name: client.name, company_name: client.company_name || '', contact: client.contact || '',
    password: '', package: client.package, start_date: client.start_date,
    night_price: client.night_price, sunday_price: client.sunday_price || 25, extra_block_price: (client as any).extra_block_price || 25,
    deposit_amount: client.deposit_amount || 0, deposit_status: client.deposit_status || 'pendiente',
    deposit_date: client.deposit_date || fmtDate(new Date()),
  })
  const set = (k: string, v: string | number) => setForm(f => ({ ...f, [k]: v }))
  const [showPwd, setShowPwd] = useState(false)
  const [copied, setCopied] = useState(false)

  function generatePassword() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'
    const pwd = Array.from({ length: 10 }, () => chars[Math.floor(Math.random() * chars.length)]).join('')
    set('password', pwd); setCopied(false)
  }
  function copyPassword() {
    navigator.clipboard.writeText(form.password)
    setCopied(true); setTimeout(() => setCopied(false), 2000)
  }

  return (
    <Modal title={`Editar — ${displayName(client)}`} onClose={onClose}>
      <label className="text-xs text-slate-500">Nombre de contacto</label>
      <input className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mb-3 mt-1" value={form.name} onChange={e => set('name', e.target.value)} />
      <label className="text-xs text-slate-500">Nombre fiscal / empresa <span className="text-slate-300">(opcional)</span></label>
      <input className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mb-3 mt-1" value={form.company_name} onChange={e => set('company_name', e.target.value)} placeholder="Ej. Pepitos Asociados S.A. de C.V." />
      <label className="text-xs text-slate-500">Correo electrónico</label>
      <input type="email" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mb-3 mt-1" value={form.contact} onChange={e => set('contact', e.target.value)} />
      <label className="text-xs text-slate-500">Nueva contraseña <span className="text-slate-300">(dejar vacío para no cambiar)</span></label>
      <div className="flex flex-wrap gap-2 mt-1 mb-1">
        <div className="relative flex-1 min-w-0 basis-full sm:basis-0">
          <input type={showPwd ? 'text' : 'password'} className="w-full border border-slate-200 rounded-lg px-3 py-2 pr-8 text-sm font-mono" value={form.password} onChange={e => set('password', e.target.value)} placeholder="••••••••" />
          <button type="button" onClick={() => setShowPwd(v => !v)} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
            {showPwd ? (
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/>
              </svg>
            ) : (
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>
              </svg>
            )}
          </button>
        </div>
        <button onClick={generatePassword} className="flex-1 sm:flex-none px-3 py-2 text-xs border border-slate-200 rounded-lg hover:bg-slate-50">Generar</button>
        {form.password && <button onClick={copyPassword} className={`flex-1 sm:flex-none px-3 py-2 text-xs rounded-lg border ${copied ? 'bg-green-50 text-green-600 border-green-200' : 'border-slate-200 hover:bg-slate-50'}`}>{copied ? '✓ Copiado' : 'Copiar'}</button>}
      </div>
      <p className="text-xs text-slate-400 mb-3">Si generas una nueva contraseña, compártela con el cliente.</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
  <div className="min-w-0">
    <label className="text-xs text-slate-500">Paquete</label>
    <select className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1 bg-white" value={form.package} onChange={e => { set('package', e.target.value); set('deposit_amount', PACKAGES[e.target.value as keyof typeof PACKAGES].price * 0.5) }}>
      <option value="elite">👑 Élite — 15 día + 7 noche/domingo</option>
      <option value="premium">🥇 Premium — 12 día + 5 noche/domingo</option>
      <option value="basic">🥈 Básico — 9 día + 3 noche/domingo</option>
      <option value="lite">🥉 Lite — 5 día</option>
    </select>
  </div>
  <div>
    <label className="text-xs text-slate-500">Inicio vigencia</label>
    <input type="date" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1" value={form.start_date} onChange={e => set('start_date', e.target.value)} />
  </div>
</div>
      <p className="text-xs text-slate-500 mb-1">Precios de turnos extra</p>
      <div className="grid grid-cols-3 gap-2 sm:gap-3 mb-3">
  <div className="min-w-0">
    <label className="text-xs text-slate-400">Noche ($)</label>
    <input type="number" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1" value={form.night_price} onChange={e => set('night_price', parseFloat(e.target.value))} />
  </div>
  <div>
    <label className="text-xs text-slate-400">Domingo ($)</label>
    <input type="number" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1" value={form.sunday_price} onChange={e => set('sunday_price', parseFloat(e.target.value))} />
  </div>
  <div>
    <label className="text-xs text-slate-400">Bloque ($)</label>
    <input type="number" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1" value={form.extra_block_price} onChange={e => set('extra_block_price', parseFloat(e.target.value))} />
  </div>
</div>
      <div className="border border-slate-100 rounded-xl p-3 mb-4 bg-slate-50">
        <p className="text-xs font-medium text-slate-600 mb-3">🔒 Depósito de garantía</p>
        <div className="grid grid-cols-2 gap-3 mb-2">
          <div className="min-w-0">
            <label className="text-xs text-slate-500">Monto ($)</label>
            <input type="number" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1 bg-white" value={form.deposit_amount} onChange={e => set('deposit_amount', parseFloat(e.target.value))} />
          </div>
          <div>
            <label className="text-xs text-slate-500">Estado</label>
            <select className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1 bg-white" value={form.deposit_status} onChange={e => set('deposit_status', e.target.value)}>
              <option value="pendiente">🟡 Pendiente</option>
              <option value="pagado">🟢 Pagado</option>
              <option value="devuelto">🔵 Devuelto</option>
              <option value="retenido">🔴 Retenido</option>
            </select>
          </div>
        </div>
        <div>
          <label className="text-xs text-slate-500">Fecha de pago del depósito</label>
          <input type="date" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1 bg-white" value={form.deposit_date} onChange={e => set('deposit_date', e.target.value)} />
        </div>
      </div>
      <div className="flex gap-2 justify-end">
        <button onClick={onClose} className="flex-1 sm:flex-none px-4 py-2.5 sm:py-2 text-sm rounded-lg border border-slate-200 sm:border-0 hover:bg-slate-100">Cancelar</button>
        <button onClick={() => onSave(form)} className="flex-1 sm:flex-none px-4 py-2.5 sm:py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700">Guardar cambios</button>
      </div>
    </Modal>
  )
}

function NewReservationModal({ clients, reservations, contracts, defaultDate, defaultSlot, onClose, onSave }:
  { clients: Client[]; reservations: Reservation[]; contracts: any[]; defaultDate?: string; defaultSlot?: string; onClose: () => void; onSave: (d: object) => void }) {
  const today = fmtDate(new Date())
  const [form, setForm] = useState({ client_id: clients[0]?.id || '', date: defaultDate || today, slot: defaultSlot || 'morning' })
  const set = (k: string, v: string) => setForm(f => ({ ...f, [k]: v }))

  const isSelectedSunday = form.date ? isSunday(form.date) : false
  const selectedClient = clients.find(c => c.id === form.client_id)
  const extraBlockPrice = selectedClient ? (selectedClient as any).extra_block_price || 25 : 25

  // Calcular si es bloque extra
  const isExtraBlock = (() => {
    if (!selectedClient || !form.date || form.slot === 'night' || isSelectedSunday) return false
    const contract = contracts.find(ct => ct.client_id === form.client_id && ct.status === 'active')
    const d = new Date(form.date + 'T12:00:00')
    let monthStart: string | null = null
    let monthEnd: string | null = null
    if (contract) {
      for (const m of [1, 2, 3]) {
        const ms = new Date(contract[`month${m}_start`] + 'T00:00:00')
        const me = new Date(contract[`month${m}_end`] + 'T23:59:59')
        if (d >= ms && d <= me) { monthStart = contract[`month${m}_start`]; monthEnd = contract[`month${m}_end`]; break }
      }
    } else {
      monthStart = selectedClient.start_date
      monthEnd = getVigencyEnd(selectedClient.start_date).toISOString().slice(0, 10)
    }
    if (!monthStart || !monthEnd) return false
    const usedQuota = reservations.filter(r => {
      if (r.client_id !== form.client_id) return false
      if (r.slot === 'night') return false
      if (new Date(r.date + 'T12:00:00').getDay() === 0) return false
      const rd = new Date(quotaDate(r) + 'T12:00:00')
      return rd >= new Date(monthStart! + 'T00:00:00') && rd <= new Date(monthEnd! + 'T23:59:59')
    }).length
    const total = PACKAGES[selectedClient.package as keyof typeof PACKAGES].dayBlocks
    return usedQuota >= total
  })()

  // Adelantar turno del mes siguiente (solo clientes habilitados)
  const [useAdvance, setUseAdvance] = useState(false)
  const advanceInfo = (() => {
    if (!selectedClient?.allow_advance || !isExtraBlock) return null
    const contract = contracts.find(ct => ct.client_id === form.client_id && ct.status === 'active')
    if (!contract) return null
    const m = [1, 2, 3].find(k => form.date >= contract[`month${k}_start`] && form.date <= contract[`month${k}_end`])
    // Mes siguiente del contrato, o Mes 1/3 de la renovación si la fecha cae en el Mes 3/3
    const next = m ? nextQuotaMonth(contract, m, contracts) : null
    if (!next) return null
    const total = PACKAGES[next.package as keyof typeof PACKAGES].dayBlocks
    const used = reservations.filter(r => {
      if (r.client_id !== form.client_id || !countsAgainstQuota(r.date, r.slot)) return false
      const q = quotaDate(r)
      return q >= next.start && q <= next.end
    }).length
    const available = total - used
    return available > 0 ? { label: next.label, available, total } : null
  })()
  const willAdvance = !!advanceInfo && useAdvance

  return (
    <Modal title="Nueva reserva" onClose={onClose}>
      <label className="text-xs text-slate-500">Cliente</label>
      <select className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1 mb-3 bg-white"
        value={form.client_id} onChange={e => set('client_id', e.target.value)}>
        {clients.map(c => <option key={c.id} value={c.id}>{displayName(c)}</option>)}
      </select>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
        <div className="min-w-0">
          <label className="text-xs text-slate-500">Fecha</label>
          <input type="date" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1"
            value={form.date} onChange={e => set('date', e.target.value)} />
          {form.date && <div className="text-xs text-slate-400 mt-1">
            {new Date(form.date + 'T12:00:00').toLocaleDateString('es-SV', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' })}
          </div>}
        </div>
        <div>
          <label className="text-xs text-slate-500">Turno</label>
          <select className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1 bg-white"
            value={form.slot} onChange={e => set('slot', e.target.value)}>
            <option value="morning">☀️ Mañana (7am–12pm)</option>
            <option value="afternoon">🌤️ Tarde (1pm–5pm)</option>
            <option value="night">🌙 Noche extra (6pm–9pm)</option>
          </select>
        </div>
      </div>
      {isSelectedSunday && (
        <p className="text-xs text-purple-600 bg-purple-50 rounded-lg p-2 mb-3">
          🗓️ Domingo — se cobrará el precio extra configurado para este cliente.
        </p>
      )}
      {advanceInfo && (
        <div className="mb-3 space-y-2">
          <p className="text-xs text-slate-500">Este cliente ya usó todos sus bloques del mes. ¿Cómo quieres reservar este turno?</p>
          <button type="button" onClick={() => setUseAdvance(false)} className={`w-full text-left rounded-xl border p-2.5 text-xs ${!useAdvance ? 'border-amber-400 bg-amber-50' : 'border-slate-200 hover:border-amber-300'}`}>
            <span className="font-semibold text-slate-700 block">💵 Bloque extra</span>
            <span className="text-slate-500">Cargo adicional de <strong>${extraBlockPrice.toFixed(2)}</strong> para el cliente.</span>
          </button>
          <button type="button" onClick={() => setUseAdvance(true)} className={`w-full text-left rounded-xl border p-2.5 text-xs ${useAdvance ? 'border-purple-500 bg-purple-50' : 'border-slate-200 hover:border-purple-300'}`}>
            <span className="font-semibold text-slate-700 block">⏩ Usar un turno del {advanceInfo.label}</span>
            <span className="text-slate-500">Sin costo extra. Le quedarán {advanceInfo.available - 1} de {advanceInfo.total} disponibles al iniciar el {advanceInfo.label}.</span>
          </button>
        </div>
      )}
      {isExtraBlock && !advanceInfo && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 mb-3">
          <p className="text-xs font-semibold text-amber-700 mb-1">⚠️ Paquete agotado este mes</p>
          <p className="text-xs text-amber-600">
            Este cliente ya usó todos sus bloques del mes. Al confirmar se reservará un bloque extra
            con costo adicional de <strong>${extraBlockPrice.toFixed(2)}</strong> para el cliente.
          </p>
        </div>
      )}
      <div className="flex gap-2 justify-end mt-2">
        <button onClick={onClose} className="flex-1 sm:flex-none px-4 py-2.5 sm:py-2 text-sm rounded-lg border border-slate-200 sm:border-0 hover:bg-slate-100">Cancelar</button>
        <button
          onClick={() => onSave({ ...form, is_extra: isExtraBlock && !willAdvance, use_next_month: willAdvance, is_admin_booking: true })}
          className={`flex-[2] sm:flex-none px-4 py-2.5 sm:py-2 text-sm text-white rounded-lg ${willAdvance ? 'bg-purple-600 hover:bg-purple-700' : isExtraBlock ? 'bg-amber-500 hover:bg-amber-600' : 'bg-blue-600 hover:bg-blue-700'}`}>
          {willAdvance ? '⏩ Confirmar turno adelantado' : isExtraBlock ? '⚠️ Confirmar bloque extra' : 'Confirmar'}
        </button>
      </div>
    </Modal>
  )
}
function EditReservationModal({ reservation, clients, onClose, onSave, onDelete }:
  { reservation: Reservation; clients: Client[]; onClose: () => void; onSave: (date: string, slot: 'morning' | 'afternoon' | 'night') => void; onDelete: () => void }) {
  const isPast = new Date(reservation.date + 'T23:59:00') < new Date()
  const client = clients.find(c => c.id === reservation.client_id)
  const [date, setDate] = useState(reservation.date)
  const [slot, setSlot] = useState<'morning' | 'afternoon' | 'night'>(reservation.slot)
  return (
    <Modal title="Editar reserva" onClose={onClose}>
      {isPast && (
        <div className="bg-amber-50 border border-amber-200 text-amber-700 text-xs rounded-xl p-3 mb-4">
          ⚠️ Esta reserva es del pasado. Cualquier cambio o eliminación afectará el historial.
        </div>
      )}
      <div className="text-sm text-slate-500 mb-4">
        Cliente: <span className="font-medium text-slate-700">{client ? displayName(client) : '?'}</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-5">
        <div className="min-w-0">
          <label className="text-xs text-slate-500">Fecha</label>
          <input type="date" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1" value={date} onChange={e => setDate(e.target.value)} />
          {date && <div className="text-xs text-slate-400 mt-1">
            {new Date(date + 'T12:00:00').toLocaleDateString('es-SV', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' })}
          </div>}
        </div>
        <div>
          <label className="text-xs text-slate-500">Turno</label>
          <select className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1 bg-white" value={slot} onChange={e => setSlot(e.target.value as 'morning' | 'afternoon' | 'night')}>
            <option value="morning">☀️ Mañana (7am–12pm)</option>
            <option value="afternoon">🌤️ Tarde (1pm–5pm)</option>
            <option value="night">🌙 Noche extra (6pm–9pm)</option>
          </select>
        </div>
      </div>
      <div className="flex gap-2 justify-between">
        <button onClick={onDelete} className="px-4 py-2.5 sm:py-2 text-sm text-red-500 border border-red-200 rounded-lg hover:bg-red-50">
          Eliminar
        </button>
        <div className="flex gap-2">
          <button onClick={onClose} className="px-3 sm:px-4 py-2.5 sm:py-2 text-sm rounded-lg hover:bg-slate-100">Cancelar</button>
          <button onClick={() => onSave(date, slot)} className="px-4 py-2.5 sm:py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700">Guardar</button>
        </div>
      </div>
    </Modal>
  )
}
function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 bg-black/40 flex items-end sm:items-center justify-center z-50 sm:p-4" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="bg-white rounded-t-2xl sm:rounded-2xl p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:pb-5 w-full sm:max-w-md border border-slate-200 max-h-[92dvh] sm:max-h-[90vh] overflow-y-auto overscroll-contain">
        <div className="flex items-center justify-between gap-3 mb-4">
          <h3 className="font-semibold text-slate-800 min-w-0 truncate">{title}</h3>
          <button onClick={onClose} aria-label="Cerrar" className="text-slate-300 hover:text-slate-500 text-xl w-9 h-9 -mr-2 flex items-center justify-center flex-shrink-0">✕</button>
        </div>
        {children}
      </div>
    </div>
  )
}
