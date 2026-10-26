'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase, Client, Reservation, PACKAGES, SLOTS, fmtDate, daysLeft, getVigencyEnd, ADMIN_EMAIL, isSunday, countsAgainstQuota, displayName, fmt$, DEPOSIT_STATUS, quotaDate, nextQuotaMonth, RENEWAL_WINDOW_DAYS, daysUntil, fmtShort, CONTRACT_STATUS, Package } from '@/lib/supabase'
import { BillHeader, BillLine } from '@/components/BillLine'
import InstallPrompt from '@/components/InstallPrompt'

const IVA = 0.13
const DAYS_SHORT = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
const MONTHS_ES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre']

export default function PortalPage() {
  const router = useRouter()
  const [client, setClient] = useState<Client | null>(null)
  const [reservations, setReservations] = useState<Reservation[]>([])
  const [allReservations, setAllReservations] = useState<Reservation[]>([])
  const [billingMonths, setBillingMonths] = useState<any[]>([])
  // contract = contrato que se está viendo (vigente o su renovación); activeContract = el vigente
  const [contract, setContract] = useState<any>(null)
  const [activeContract, setActiveContract] = useState<any>(null)
  const [allContracts, setAllContracts] = useState<any[]>([])
  const [renewBusy, setRenewBusy] = useState(false)
  // Paquete elegido para la renovación (null = selector cerrado)
  const [renewPick, setRenewPick] = useState<Package | null>(null)
  const [renewErr, setRenewErr] = useState<string | null>(null)
  const [showHistory, setShowHistory] = useState(false)
  const [selectedContractMonth, setSelectedContractMonth] = useState<number>(1)
  const [date, setDate] = useState(fmtDate(new Date()))
  const [slot, setSlot] = useState('morning')
  const [alert, setAlert] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [portalTab, setPortalTab] = useState<'reservas' | 'calendario' | 'facturacion'>('reservas')
  const [calMonthOffset, setCalMonthOffset] = useState(0)
  const [useAdvance, setUseAdvance] = useState(false)

  useEffect(() => {
    async function init() {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { router.push('/login'); return }
      if (user.email === ADMIN_EMAIL) { router.push('/admin'); return }
      const { data: byUserId } = await supabase.from('clients').select('*').eq('auth_user_id', user.id).single()
      if (byUserId) {
        setClient(byUserId)
        loadClientData(byUserId.id)
      } else {
        const { data: byEmail } = await supabase.from('clients').select('*').eq('contact', user.email).single()
        if (byEmail) { setClient(byEmail); loadClientData(byEmail.id) }
      }
      setLoading(false)
    }
    init()
  }, [router])

  async function loadClientData(clientId: string) {
    const [resRes, allResRes, billRes, conRes] = await Promise.all([
      fetch(`/api/reservations?client_id=${clientId}`),
      fetch(`/api/reservations`),
      fetch(`/api/billing?client_id=${clientId}`),
      fetch(`/api/contracts?client_id=${clientId}`),
    ])
    setReservations(await resRes.json())
    setAllReservations(await allResRes.json())
    const bills = await billRes.json()
setBillingMonths(bills)
    const cons = await conRes.json()
    setAllContracts(Array.isArray(cons) ? cons : [])
    if (cons.length > 0) {
      const activeContract = cons.find((c: any) => c.status === 'active') || cons.find((c: any) => c.status === 'upcoming')
      setActiveContract(activeContract || null)
      if (activeContract) {
        setContract(activeContract)
        const today = new Date()
        const currentMonth =
          today >= new Date(activeContract.month1_start) && today <= new Date(activeContract.month1_end + 'T23:59:59') ? 1 :
          today >= new Date(activeContract.month2_start) && today <= new Date(activeContract.month2_end + 'T23:59:59') ? 2 :
          today >= new Date(activeContract.month3_start) && today <= new Date(activeContract.month3_end + 'T23:59:59') ? 3 : 1
        setSelectedContractMonth(currentMonth)
      }
    }
  }

  // Al elegir una fecha, mostrar el contrato y el mes al que pertenece
  // (así los cupos y avisos corresponden a esa fecha, incluso en la renovación)
  useEffect(() => {
    const candidates = allContracts.filter((c: any) => c.status === 'active' || c.status === 'upcoming')
    const target = candidates.find((c: any) => date >= c.month1_start && date <= c.month3_end)
    if (!target) return
    const m = [1, 2, 3].find(n => date >= target[`month${n}_start`] && date <= target[`month${n}_end`]) || 1
    setContract(target)
    setSelectedContractMonth(m)
  }, [date, allContracts])

  async function confirmRenewal(pkgChoice: Package) {
    if (!client || !activeContract) return
    setRenewBusy(true); setRenewErr(null); setAlert(null)
    const res = await fetch('/api/contracts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'renew', requested_by: 'client', previous_contract_id: activeContract.id, package: pkgChoice }),
    })
    const json = await res.json()
    setRenewBusy(false)
    if (!res.ok) { setRenewErr(json.error); return }
    setRenewPick(null)
    setAlert({ type: 'ok', msg: `✅ Renovación confirmada: contrato ${json.contract_number}, del ${fmtShort(json.month1_start)} al ${fmtShort(json.month3_end)}. Ya puedes reservar turnos del nuevo periodo.` })
    loadClientData(client.id)
  }

  async function declineRenewal() {
    if (!client || !activeContract) return
    if (!confirm('¿Confirmas que no renovarás tu contrato? Puedes cambiar de opinión mientras tu contrato siga vigente.')) return
    setRenewBusy(true)
    await fetch('/api/contracts', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: activeContract.id, renewal_request: 'no_renovar' }),
    })
    setRenewBusy(false)
    loadClientData(client.id)
  }

  async function logout() {
    await supabase.auth.signOut()
    router.push('/login')
  }

  async function makeReservation() {
    if (!client) return
    setSaving(true); setAlert(null)
    const res = await fetch('/api/reservations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: client.id, date, slot, is_extra: isExtraBlock && !willAdvance, use_next_month: willAdvance }),
    })
    const json = await res.json()
    setSaving(false)
    if (!res.ok) { setAlert({ type: 'err', msg: json.error }); return }
    setUseAdvance(false)
    setAlert({ type: 'ok', msg: `✅ Reserva confirmada${json.advance_month_start ? ' (adelantada del mes siguiente)' : ''}: ${new Date(json.date + 'T12:00:00').toLocaleDateString('es-SV', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })} · ${SLOTS[json.slot as keyof typeof SLOTS].label}` })
    loadClientData(client.id)
  }

  async function cancelReservation(id: string, date: string) {
    const resDate = new Date(date + 'T00:00:00')
    const hoy = new Date()
    hoy.setHours(0, 0, 0, 0)
    const diffDays = Math.ceil((resDate.getTime() - hoy.getTime()) / (1000 * 60 * 60 * 24))
    if (diffDays <= 2) {
      setAlert({ type: 'err', msg: '⚠️ No puedes cancelar una reserva con 2 días o menos de anticipación. Contacta al administrador.' })
      return
    }
    if (!confirm('¿Cancelar esta reserva?')) return
    await fetch(`/api/reservations/${id}`, { method: 'DELETE' })
    setReservations(prev => prev.filter(r => r.id !== id))
    setAllReservations(prev => prev.filter(r => r.id !== id))
  }

  if (loading) return <div className="min-h-screen flex items-center justify-center text-slate-400 text-sm">Cargando…</div>

  if (!client) return (
    <div className="min-h-screen flex items-center justify-center px-4">
      <div className="text-center max-w-sm">
        <div className="text-4xl mb-4">⚠️</div>
        <h2 className="font-semibold text-slate-700 mb-2">Cuenta no vinculada</h2>
        <p className="text-slate-400 text-sm mb-4">Contacta al administrador.</p>
        <button onClick={logout} className="text-sm text-blue-600 hover:underline">Cerrar sesión</button>
      </div>
    </div>
  )

  // Filtrar reservas por mes del contrato seleccionado
  const monthReservations = contract ? reservations.filter(r => {
    const rd = new Date(quotaDate(r) + 'T12:00:00')
    const mStart = new Date(contract[`month${selectedContractMonth}_start`] + 'T00:00:00')
    const mEnd = new Date(contract[`month${selectedContractMonth}_end`] + 'T23:59:59')
    return rd >= mStart && rd <= mEnd
  }) : reservations

  const pkg = PACKAGES[client.package]
  const maxBookableDate = (() => {
    const d = new Date()
    d.setDate(d.getDate() + 14)
    return fmtDate(d)
  })()
  const usedQuota = monthReservations.filter(r => countsAgainstQuota(r.date, r.slot)).length
  const nightSundayTurns = monthReservations
    .filter(r => r.slot === 'night' || isSunday(r.date))
    .sort((a, b) => a.date.localeCompare(b.date))
  const nightSundayExtra = nightSundayTurns.slice(pkg.nightBlocks)
  const nights = nightSundayExtra.filter(r => !isSunday(r.date)).length
  const sundays = nightSundayExtra.filter(r => isSunday(r.date)).length
  const remainingNight = Math.max(0, pkg.nightBlocks - nightSundayTurns.length)
  const total = pkg.dayBlocks
  const remaining = Math.max(0, total - usedQuota)
  const extraBlocks = monthReservations.filter(r => countsAgainstQuota(r.date, r.slot)).length - total
  const extraBlocksCount = extraBlocks > 0 ? extraBlocks : 0
  const pct = Math.round((Math.min(usedQuota, total) / total) * 100)
  // Días restantes del mes de contrato en curso y fin de vigencia del contrato
  // (sin contrato se mantiene el cálculo anterior de 30 días desde el inicio)
  const nowD = new Date()
  const curC = activeContract || contract
  const curMonthEnd = curC
    ? [1, 2, 3].map(m => new Date(curC[`month${m}_end`] + 'T23:59:59'))
        .find((e, i) => nowD >= new Date(curC[`month${i + 1}_start`] + 'T00:00:00') && nowD <= e)
    : null
  const dl = curC
    ? (curMonthEnd ? Math.max(0, Math.ceil((curMonthEnd.getTime() - nowD.getTime()) / 86400000)) : 0)
    : daysLeft(client.start_date)
  const end = curC ? new Date(curC.month3_end + 'T12:00:00') : getVigencyEnd(client.start_date)

  // Renovación del contrato vigente
  const renewal = activeContract
    ? allContracts.find((ct: any) => ct.previous_contract_id === activeContract.id && ct.status !== 'cancelled')
    : null
  const daysToEnd = activeContract ? daysUntil(activeContract.month3_end) : null
  const inRenewalWindow = !!activeContract && activeContract.status === 'active' && !renewal && daysToEnd !== null && daysToEnd <= RENEWAL_WINDOW_DAYS
  const beyondContract = !!activeContract && !renewal && date > activeContract.month3_end
  const viewableContracts = [activeContract, renewal].filter(Boolean)
  const historyContracts = [...allContracts]
    .filter((ct: any) => ct.status !== 'cancelled')
    .sort((a: any, b: any) => b.month1_start.localeCompare(a.month1_start))

  // Selector de paquete para la renovación
  const currentPkgKey = (activeContract?.package || client.package) as Package
  const pickedDeposit = renewPick ? PACKAGES[renewPick].price * 0.5 : 0
  const depositDiff = pickedDeposit - (client.deposit_amount || 0)
  const renewPicker = renewPick && (
    <div className="mt-3 space-y-2">
      <p className="text-xs font-medium text-slate-600">Elige el paquete para tu nuevo contrato:</p>
      {(Object.keys(PACKAGES) as Package[]).map(k => {
        const p = PACKAGES[k]
        const sel = renewPick === k
        return (
          <button key={k} type="button" onClick={() => setRenewPick(k)}
            className={`w-full text-left rounded-xl border p-2.5 transition-all bg-white ${sel ? 'border-blue-500 ring-1 ring-blue-500' : 'border-slate-200 hover:border-blue-300'}`}>
            <div className="flex items-center gap-2">
              <span className={`w-4 h-4 rounded-full border-2 flex-shrink-0 ${sel ? 'border-blue-600 bg-blue-600 shadow-[inset_0_0_0_2px_white]' : 'border-slate-300'}`} />
              <span className="text-sm font-semibold text-slate-700">{p.label}</span>
              {k === currentPkgKey && <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">tu plan actual</span>}
              <span className="ml-auto text-sm font-semibold text-slate-700 whitespace-nowrap">{fmt$(p.price)}<span className="text-xs font-normal text-slate-400">+IVA/mes</span></span>
            </div>
            <div className="text-xs text-slate-500 mt-1 pl-6">
              {p.dayBlocks} turnos de día{p.nightBlocks > 0 ? ` + ${p.nightBlocks} de noche/domingo` : ' · noches y domingos con cargo extra'} al mes
            </div>
          </button>
        )
      })}
      {renewPick !== currentPkgKey && client.deposit_amount > 0 && Math.abs(depositDiff) >= 0.01 && (
        <p className="text-xs text-slate-600 bg-white rounded-lg border border-slate-200 p-2">
          Al cambiar a {PACKAGES[renewPick].label}, el depósito de garantía pasa a {fmt$(pickedDeposit)}.
          {depositDiff > 0 ? ` Tendrás que completar ${fmt$(depositDiff)}.` : ` Se te devolverá la diferencia de ${fmt$(-depositDiff)}.`}
        </p>
      )}
      <p className="text-xs text-slate-500">El nuevo periodo empieza el {activeContract ? fmtShort((() => { const d = new Date(activeContract.month3_end + 'T12:00:00'); d.setDate(d.getDate() + 1); return fmtDate(d) })()) : ''}. El administrador te contactará para firmar la prórroga.</p>
      {renewErr && <p className="text-xs text-red-600 bg-red-50 rounded-lg p-2">{renewErr}</p>}
      <div className="grid grid-cols-2 gap-2">
        <button onClick={() => confirmRenewal(renewPick)} disabled={renewBusy} className="bg-blue-600 text-white rounded-xl py-2.5 text-sm font-medium hover:bg-blue-700 disabled:opacity-50">
          {renewBusy ? 'Procesando…' : 'Confirmar renovación'}
        </button>
        <button onClick={() => { setRenewPick(null); setRenewErr(null) }} disabled={renewBusy} className="bg-white border border-slate-200 text-slate-600 rounded-xl py-2.5 text-sm font-medium hover:bg-slate-50 disabled:opacity-50">
          Volver
        </button>
      </div>
    </div>
  )
  const extraBlockPrice = (client as any).extra_block_price || 25
  const baseNeto = pkg.price
  const nightNeto = nights * client.night_price
  const sundayNeto = sundays * (client.sunday_price || 25)
  const extraBlockNeto = extraBlocksCount * extraBlockPrice
  const totalNeto = baseNeto + nightNeto + sundayNeto + extraBlockNeto
  const baseIva = baseNeto * IVA
  const nightIva = nightNeto * IVA
  const sundayIva = sundayNeto * IVA
  const totalIva = totalNeto * IVA
  const totalConIva = totalNeto * (1 + IVA)
  const depStatus = client.deposit_status ? DEPOSIT_STATUS[client.deposit_status] : null

  // Estado de pago del mes seleccionado
  const selectedMonthStart = contract ? contract[`month${selectedContractMonth}_start`] : null
const selectedBillingMonth = billingMonths.find((b: any) => b.month_start === selectedMonthStart)
const pkgStatus = selectedBillingMonth?.package_status || 'pendiente'

  const extraReservations = monthReservations
    .filter(r => r.slot === 'night' || isSunday(r.date))
    .map(r => ({ ...r, chargeStatus: (r as any).charge_status || 'programado' }))
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(pkg.nightBlocks)

  const isSelectedSunday = isSunday(date)
  const isSelectedNight = slot === 'night'
  const isExtraBlock = !isSelectedSunday && !isSelectedNight && remaining <= 0 && (slot === 'morning' || slot === 'afternoon') && !isSunday(date)
  const canBook = (isSelectedSunday || isSelectedNight || remaining > 0 || isExtraBlock) && !beyondContract

  // Adelantar turno del mes siguiente (solo clientes habilitados)
  const dateContractMonth = contract ? ([1, 2, 3].find(m => date >= contract[`month${m}_start`] && date <= contract[`month${m}_end`]) || null) : null
  // Mes siguiente del contrato, o Mes 1/3 de la renovación si la fecha cae en el Mes 3/3
  const nextInfo = dateContractMonth ? nextQuotaMonth(contract, dateContractMonth, allContracts) : null
  const nextTotal = nextInfo ? PACKAGES[nextInfo.package].dayBlocks : 0
  const nextMonthAvailable = nextInfo ? Math.max(0, nextTotal - reservations.filter(r => {
    const q = quotaDate(r)
    return countsAgainstQuota(r.date, r.slot) && q >= nextInfo.start && q <= nextInfo.end
  }).length) : 0
  const canAdvance = !!client.allow_advance && isExtraBlock && nextMonthAvailable > 0
  const willAdvance = canAdvance && useAdvance

  // Mes actual del contrato
  const today2 = new Date()
  const currentContractMonth = contract ? (
    today2 >= new Date(contract.month1_start) && today2 <= new Date(contract.month1_end + 'T23:59:59') ? 1 :
    today2 >= new Date(contract.month2_start) && today2 <= new Date(contract.month2_end + 'T23:59:59') ? 2 :
    today2 >= new Date(contract.month3_start) && today2 <= new Date(contract.month3_end + 'T23:59:59') ? 3 : null
  ) : null

  function chargeStatusLabel(status: string) {
    if (status === 'cobrado') return { label: '✓ Cobrado', color: 'bg-green-50 text-green-600' }
    if (status === 'por_cobrar') return { label: '⏳ Por cobrar', color: 'bg-orange-50 text-orange-600' }
    return { label: '🔒 Programado', color: 'bg-slate-100 text-slate-500' }
  }

  // Calendar
  const today = new Date()
  const calRef = new Date(today.getFullYear(), today.getMonth() + calMonthOffset, 1)
  const calFirstDay = calRef.getDay()
  const calDaysInMonth = new Date(calRef.getFullYear(), calRef.getMonth() + 1, 0).getDate()
  const todayStr = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')}`

  function getDateStr(day: number) {
    return `${calRef.getFullYear()}-${String(calRef.getMonth()+1).padStart(2,'0')}-${String(day).padStart(2,'0')}`
  }

  function getDayReservations(dateStr: string) {
    const mine = reservations.filter(r => r.date === dateStr)
    const others = allReservations.filter(r => r.date === dateStr && r.client_id !== client!.id)
    return { mine, others }
  }

  const slotDot: Record<string, string> = {
    morning: 'bg-blue-400',
    afternoon: 'bg-green-400',
    night: 'bg-amber-400',
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <nav className="bg-white border-b border-slate-200 px-4 py-2.5 sm:py-3 flex items-center gap-2 sm:gap-3 sticky top-0 z-30">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 mr-auto">
          <img src="/Logo%20M%20Negro.png" alt="Modulare" className="w-8 h-8 sm:w-10 sm:h-10 object-contain flex-shrink-0" />
          <span className="text-base sm:text-xl font-semibold text-slate-800 truncate" style={{ fontFamily: 'Fraunces, serif' }}>Modulare Flex Office</span>
        </div>
        <span className="hidden sm:inline text-xs bg-slate-100 text-slate-500 px-2 py-1 rounded-full">Portal de clientes</span>
        <button onClick={logout} className="text-xs text-slate-400 hover:text-slate-600 px-1 py-2 flex-shrink-0">Salir</button>
      </nav>

      <div className="max-w-lg mx-auto p-3 sm:p-4 space-y-3 sm:space-y-4 pb-safe">
        <InstallPrompt />

        {/* Summary */}
        <div className="bg-white rounded-2xl border border-slate-200 p-3 sm:p-4">
          <div className="flex items-start gap-3 mb-3">
            <div className="w-11 h-11 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-semibold flex-shrink-0">
              {displayName(client).split(' ').map((x: string) => x[0]).slice(0, 2).join('')}
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-semibold leading-snug break-words">{displayName(client)}</div>
              {client.company_name && <div className="text-xs text-slate-400">{client.name}</div>}
              <div className="text-xs text-slate-400">Paquete {pkg.label} · {fmt$(pkg.price)}+IVA/mes</div>
              {curC && <div className="text-xs text-slate-500 font-medium mt-0.5">{curC.contract_number}</div>}
            </div>
            <span className={`text-xs px-2.5 py-1.5 rounded-xl font-medium text-center leading-tight flex-shrink-0 ${dl <= 5 ? 'bg-amber-50 text-amber-600' : 'bg-blue-50 text-blue-600'}`}>
              <span className="text-base font-semibold block">{dl}d</span>
              <span className="text-[11px] font-normal">restantes</span>
            </span>
          </div>

          {/* Selector de contrato (vigente / renovación) */}
          {viewableContracts.length > 1 && (
            <div className="flex flex-wrap gap-1 mb-2">
              {viewableContracts.map((ct: any) => {
                const isSel = contract?.id === ct.id
                return (
                  <button key={ct.id} onClick={() => { setContract(ct); setSelectedContractMonth(ct.status === 'upcoming' ? 1 : (currentContractMonthOf(ct) || 1)) }}
                    className={`text-xs px-2.5 py-1 rounded-full border transition-all whitespace-nowrap ${isSel ? 'bg-slate-800 text-white border-slate-800' : 'border-slate-200 text-slate-500 hover:border-slate-400'}`}>
                    {ct.contract_number} · {ct.status === 'upcoming' ? 'nuevo' : 'actual'}
                  </button>
                )
              })}
            </div>
          )}

          {/* Selector de mes del contrato */}
          {contract && (
            <div className="mb-3">
              <div className="flex flex-wrap gap-1 mb-1">
                {[1,2,3].map(m => {
                  const mStart = new Date(contract[`month${m}_start`] + 'T00:00:00')
                  const mEnd = new Date(contract[`month${m}_end`] + 'T23:59:59')
                  const isCurrentM = new Date() >= mStart && new Date() <= mEnd
                  const isSelected = selectedContractMonth === m
                  return (
                    <button key={m} onClick={() => setSelectedContractMonth(m)}
                      className={`text-xs px-2.5 py-1 rounded-full border transition-all whitespace-nowrap ${isSelected ? 'bg-blue-600 text-white border-blue-600' : 'border-slate-200 text-slate-500 hover:border-blue-300'}`}>
                      Mes {m}/3 {isCurrentM ? '●' : ''}
                    </button>
                  )
                })}
              </div>
              <div className="text-xs text-slate-400">
                {new Date(contract[`month${selectedContractMonth}_start`] + 'T12:00:00').toLocaleDateString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric' })} → {new Date(contract[`month${selectedContractMonth}_end`] + 'T12:00:00').toLocaleDateString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric' })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-6 sm:grid-cols-5 gap-2">
            <div className="col-span-3 sm:col-span-1 min-w-0 bg-slate-50 rounded-xl p-3"><div className="text-xs text-slate-400 mb-1">Usados</div><div className="text-xl font-semibold">{Math.min(usedQuota, total)}/{total}</div></div>
            <div className="col-span-3 sm:col-span-1 min-w-0 bg-slate-50 rounded-xl p-3"><div className="text-xs text-slate-400 mb-1 truncate">Disponibles</div><div className={`text-xl font-semibold ${remaining === 0 ? 'text-red-500' : remaining <= 1 ? 'text-amber-500' : 'text-green-600'}`}>{remaining}</div></div>
            <div className="col-span-2 sm:col-span-1 min-w-0 bg-slate-50 rounded-xl p-3"><div className="text-xs text-slate-400 mb-1 truncate">Noches</div><div className="text-xl font-semibold">{nights}</div>{nights > 0 && <div className="text-xs text-amber-600">{fmt$(nightNeto)}</div>}</div>
            <div className="col-span-2 sm:col-span-1 min-w-0 bg-slate-50 rounded-xl p-3"><div className="text-xs text-slate-400 mb-1 truncate">Domingos</div><div className="text-xl font-semibold">{sundays}</div>{sundays > 0 && <div className="text-xs text-purple-600">{fmt$(sundayNeto)}</div>}</div>
            <div className="col-span-2 sm:col-span-1 min-w-0 bg-slate-50 rounded-xl p-3"><div className="text-xs text-slate-400 mb-1 truncate">Extras</div><div className={`text-xl font-semibold ${extraBlocksCount > 0 ? 'text-blue-600' : ''}`}>{extraBlocksCount}</div>{extraBlocksCount > 0 && <div className="text-xs text-blue-600">{fmt$(extraBlocksCount * extraBlockPrice)}</div>}</div>
          </div>
          <div className="mt-3 h-2 bg-slate-100 rounded-full overflow-hidden">
            <div className={`h-full rounded-full ${pct >= 100 ? 'bg-red-400' : pct >= 75 ? 'bg-amber-400' : 'bg-blue-400'}`} style={{ width: `${pct}%` }} />
          </div>
          <div className="text-xs text-slate-400 mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>Vigencia hasta {end.toLocaleDateString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric' })}{renewal ? ` · renovado hasta ${fmtShort(renewal.month3_end)}` : ''}</span>
            {historyContracts.length > 0 && (
              <button onClick={() => setShowHistory(h => !h)} className="ml-auto text-blue-600 hover:underline py-1">
                {showHistory ? 'Ocultar contratos' : `Mis contratos (${historyContracts.length})`}
              </button>
            )}
          </div>

          {showHistory && (
            <div className="mt-2 space-y-2">
              {historyContracts.map((ct: any) => {
                const st = ct.status === 'upcoming'
                  ? { label: 'Próximo', color: CONTRACT_STATUS.upcoming.color }
                  : (CONTRACT_STATUS[ct.status] || { label: ct.status, color: 'bg-slate-100 text-slate-500' })
                const ctRes = reservations.filter(r => r.date >= ct.month1_start && r.date <= ct.month3_end)
                const ctDay = ctRes.filter(r => countsAgainstQuota(r.date, r.slot)).length
                const ctNightSun = ctRes.length - ctDay
                return (
                  <div key={ct.id} className="rounded-xl bg-slate-50 border border-slate-100 p-2.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium text-slate-700">{ct.contract_number}</span>
                      <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${st.color}`}>{st.label}</span>
                      <span className="text-xs text-slate-500">{PACKAGES[ct.package as Package]?.label}</span>
                    </div>
                    <div className="text-xs text-slate-400 mt-0.5">
                      {fmtShort(ct.month1_start)} → {fmtShort(ct.month3_end)} · {ctDay} bloques de día{ctNightSun > 0 ? ` · ${ctNightSun} noche/domingo` : ''}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Renovación del contrato */}
        {renewal && renewal.status === 'upcoming' && (
          <div className="rounded-2xl border border-green-200 bg-green-50 p-3 sm:p-4">
            <div className="font-semibold text-green-800 text-sm">✓ Renovación confirmada · {renewal.contract_number}</div>
            <p className="text-xs text-green-700 mt-1">Tu nuevo periodo va del {fmtShort(renewal.month1_start)} al {fmtShort(renewal.month3_end)}. Ya puedes reservar turnos de ese periodo, con hasta 2 semanas de anticipación.</p>
          </div>
        )}
        {inRenewalWindow && daysToEnd !== null && daysToEnd >= 0 && (
          activeContract.renewal_request === 'no_renovar' ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-3 sm:p-4">
              <div className="font-semibold text-slate-700 text-sm">Indicaste que no renovarás</div>
              <p className="text-xs text-slate-500 mt-1">Tu contrato termina el {fmtShort(activeContract.month3_end)}. Si cambias de opinión, puedes renovar mientras siga vigente.</p>
              {renewPick ? renewPicker : (
                <button onClick={() => setRenewPick(activeContract.package as Package)} disabled={renewBusy} className="mt-3 w-full border border-blue-200 text-blue-600 rounded-xl py-2.5 text-sm font-medium hover:bg-blue-50 disabled:opacity-50">
                  Cambié de opinión, deseo renovar
                </button>
              )}
            </div>
          ) : (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 sm:p-4">
              <div className="font-semibold text-amber-800 text-sm">
                Tu contrato termina {daysToEnd === 0 ? 'hoy' : daysToEnd === 1 ? 'mañana' : `en ${daysToEnd} días`} ({fmtShort(activeContract.month3_end)})
              </div>
              <p className="text-xs text-amber-700 mt-1">¿Deseas renovar por 3 meses más? Puedes mantener tu Paquete {PACKAGES[activeContract.package as Package]?.label} o cambiar a otro. Al confirmar podrás reservar turnos del nuevo periodo de inmediato.</p>
              {renewPick ? renewPicker : (
              <div className="grid grid-cols-2 gap-2 mt-3">
                <button onClick={() => setRenewPick(activeContract.package as Package)} disabled={renewBusy} className="bg-blue-600 text-white rounded-xl py-2.5 text-sm font-medium hover:bg-blue-700 disabled:opacity-50">
                  {renewBusy ? 'Procesando…' : 'Sí, renovar'}
                </button>
                <button onClick={declineRenewal} disabled={renewBusy} className="bg-white border border-slate-200 text-slate-600 rounded-xl py-2.5 text-sm font-medium hover:bg-slate-50 disabled:opacity-50">
                  No renovaré
                </button>
              </div>
              )}
            </div>
          )
        )}
        {inRenewalWindow && daysToEnd !== null && daysToEnd < 0 && (
          <div className="rounded-2xl border border-red-200 bg-red-50 p-3 sm:p-4">
            <div className="font-semibold text-red-700 text-sm">Tu contrato venció el {fmtShort(activeContract.month3_end)}</div>
            <p className="text-xs text-red-600 mt-1">Comunícate con el administrador si deseas renovarlo.</p>
          </div>
        )}

        {/* Tabs */}
        <div className="flex bg-slate-100 rounded-xl p-1 gap-1">
          <button onClick={() => setPortalTab('reservas')} className={`flex-1 min-w-0 text-[13px] sm:text-sm py-2.5 sm:py-2 rounded-lg transition-all whitespace-nowrap ${portalTab === 'reservas' ? 'bg-white shadow-sm font-medium' : 'text-slate-500'}`}>📅 Reservas</button>
          <button onClick={() => setPortalTab('calendario')} className={`flex-1 min-w-0 text-[13px] sm:text-sm py-2.5 sm:py-2 rounded-lg transition-all whitespace-nowrap ${portalTab === 'calendario' ? 'bg-white shadow-sm font-medium' : 'text-slate-500'}`}>📆 Calendario</button>
          <button onClick={() => setPortalTab('facturacion')} className={`flex-1 min-w-0 text-[13px] sm:text-sm py-2.5 sm:py-2 rounded-lg transition-all whitespace-nowrap ${portalTab === 'facturacion' ? 'bg-white shadow-sm font-medium' : 'text-slate-500'}`}>💰 Facturación</button>
        </div>

        {/* ── RESERVAS ── */}
        {portalTab === 'reservas' && (
          <div className="space-y-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-3 sm:p-4">
              <h3 className="font-semibold text-slate-700 mb-3">Reservar un bloque</h3>
              {alert && <div className={`text-sm rounded-xl p-3 mb-3 ${alert.type === 'ok' ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}>{alert.msg}</div>}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
                <div className="min-w-0">
                  <label className="text-xs text-slate-500 mb-1 block">Fecha</label>
                  <input type="date" min={fmtDate(new Date())} max={maxBookableDate} value={date} onChange={e => setDate(e.target.value)} className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm" />
                  {date && <div className="text-xs text-slate-400 mt-1">{new Date(date + 'T12:00:00').toLocaleDateString('es-SV', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' })}</div>}
                </div>
                <div>
                  <label className="text-xs text-slate-500 mb-1 block">Turno</label>
                  <select value={slot} onChange={e => setSlot(e.target.value)} className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm bg-white">
                    <option value="morning">☀️ Mañana (7am–12pm)</option>
                    <option value="afternoon">🌤️ Tarde (1pm–5pm)</option>
                    <option value="night">🌙 Noche extra (6pm–9pm)</option>
                  </select>
                </div>
              </div>
              <p className="text-xs text-slate-400 mb-3">📅 Puedes reservar con hasta 2 semanas de anticipación — la fecha más lejana disponible hoy es el {new Date(maxBookableDate + 'T12:00:00').toLocaleDateString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric' })}. Vuelve más adelante para reservar fechas posteriores.</p>
              {beyondContract && (
                <p className="text-xs text-red-600 bg-red-50 rounded-lg p-2 mb-3">
                  Esta fecha es posterior al fin de tu contrato ({fmtShort(activeContract.month3_end)}).
                  {inRenewalWindow && (daysToEnd ?? -1) >= 0 ? ' Confirma la renovación arriba para poder reservarla.' : ' Comunícate con el administrador.'}
                </p>
              )}
              {!beyondContract && (isSelectedSunday || isSelectedNight) && (
                remainingNight > 0
                  ? <p className="text-xs text-green-600 bg-green-50 rounded-lg p-2 mb-3">✓ Incluido en tu paquete ({remainingNight} turno{remainingNight === 1 ? '' : 's'} de noche/domingo disponibles este mes).</p>
                  : <p className="text-xs text-purple-600 bg-purple-50 rounded-lg p-2 mb-3">Cupo de noche/domingo agotado: costo extra de <strong>{fmt$(isSelectedSunday ? (client.sunday_price || 25) : client.night_price)}</strong> por turno.</p>
              )}
              {isExtraBlock && !canAdvance && <p className="text-xs text-blue-600 bg-blue-50 rounded-lg p-2 mb-3">Paquete agotado: se aplicará cargo extra de <strong>{fmt$(extraBlockPrice)}</strong> por este bloque adicional.</p>}
              {canAdvance && (
                <div className="mb-3 space-y-2">
                  <p className="text-xs text-slate-500">Ya usaste todos los bloques de este mes. ¿Cómo quieres reservar este turno?</p>
                  <button type="button" onClick={() => setUseAdvance(false)} className={`w-full text-left rounded-xl border p-2.5 text-xs transition-all ${!useAdvance ? 'border-blue-500 bg-blue-50' : 'border-slate-200 hover:border-blue-300'}`}>
                    <span className="font-semibold text-slate-700 block">💵 Bloque extra</span>
                    <span className="text-slate-500">Se aplicará un cargo adicional de <strong>{fmt$(extraBlockPrice)}</strong>+IVA.</span>
                  </button>
                  <button type="button" onClick={() => setUseAdvance(true)} className={`w-full text-left rounded-xl border p-2.5 text-xs transition-all ${useAdvance ? 'border-purple-500 bg-purple-50' : 'border-slate-200 hover:border-purple-300'}`}>
                    <span className="font-semibold text-slate-700 block">⏩ Usar un turno del {nextInfo?.label}</span>
                    <span className="text-slate-500">Sin costo extra. Se descontará del próximo mes: tendrás {nextMonthAvailable - 1} de {nextTotal} disponibles al iniciar el {nextInfo?.label}.</span>
                  </button>
                </div>
              )}
              <button onClick={makeReservation} disabled={saving || !canBook} className="w-full bg-blue-600 text-white rounded-xl py-3 sm:py-2.5 text-base sm:text-sm font-medium hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
                {saving ? 'Confirmando…' : '📅 Confirmar reserva'}
              </button>
              {!canBook && !beyondContract && <p className="text-xs text-red-500 text-center mt-2">No tienes bloques disponibles en tu paquete actual.</p>}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-3 sm:p-4">
              <h3 className="font-semibold text-slate-700 mb-3">Mis reservas</h3>
              {reservations.length === 0 && <p className="text-slate-400 text-sm text-center py-4">Sin reservas activas</p>}
              <div className="space-y-2">
                {reservations.filter(r => {
  if (!contract) return true
  const rd = new Date(r.date + 'T12:00:00')
  const mStart = new Date(contract[`month${selectedContractMonth}_start`] + 'T00:00:00')
  const mEnd = new Date(contract[`month${selectedContractMonth}_end`] + 'T23:59:59')
  return rd >= mStart && rd <= mEnd
}).sort((a, b) => a.date.localeCompare(b.date)).map(r => {
                  const slotInfo = SLOTS[r.slot as keyof typeof SLOTS]
                  const isPast = new Date(r.date + 'T23:59:00') < new Date()
                  const isDom = isSunday(r.date)
                  const isExtraBlockRes = !isDom && r.slot !== 'night' && countsAgainstQuota(r.date, r.slot) && monthReservations.filter(rx => countsAgainstQuota(rx.date, rx.slot)).indexOf(r) >= total
                  const extraCost = isDom ? (client.sunday_price || 25) : r.slot === 'night' ? client.night_price : isExtraBlockRes ? extraBlockPrice : 0
                  return (
                    <div key={r.id} className={`flex items-center gap-3 p-2.5 rounded-xl bg-slate-50 ${isPast ? 'opacity-50' : ''}`}>
                      <span className={`w-2 h-2 rounded-full flex-shrink-0 ${r.slot === 'morning' ? 'bg-blue-400' : r.slot === 'afternoon' ? 'bg-green-400' : 'bg-amber-400'}`} />
                      <div className="flex-1 min-w-0 text-sm">
                        <span className="font-medium">{new Date(r.date + 'T12:00:00').toLocaleDateString('es-SV', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })}</span>
                        <span className="text-slate-400"> · {slotInfo.label}</span>
                        {contract && (() => {
  const rd = new Date(r.date + 'T12:00:00')
  for (const m of [1,2,3]) {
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
                        {r.advance_month_start && <span className="ml-1 text-xs px-1.5 py-0.5 rounded font-medium bg-purple-50 text-purple-600">⏩ del mes siguiente</span>}
                        {extraCost > 0 && <span className="ml-2 text-xs text-amber-600">+{fmt$(extraCost)}</span>}
                        {isPast && <span className="ml-2 text-xs text-slate-300">pasado</span>}
                      </div>
                      {!isPast && <button onClick={() => cancelReservation(r.id, r.date)} aria-label="Cancelar reserva" className="text-sm text-slate-400 hover:text-red-400 w-9 h-9 -mr-1 flex items-center justify-center rounded-lg flex-shrink-0">✕</button>}
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        )}

        {/* ── CALENDARIO ── */}
        {portalTab === 'calendario' && (
          <div className="bg-white rounded-2xl border border-slate-200 p-3 sm:p-4">
            <div className="flex items-center gap-2 mb-3">
              <h3 className="font-semibold text-slate-700 mr-auto">
                {MONTHS_ES[calRef.getMonth()]} {calRef.getFullYear()}
              </h3>
              <button onClick={() => setCalMonthOffset(o => o - 1)} aria-label="Mes anterior" className="w-9 h-9 flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-500 text-lg">‹</button>
              <button onClick={() => setCalMonthOffset(0)} className="text-xs px-2 h-9 rounded-lg hover:bg-slate-100 text-slate-500">Hoy</button>
              <button onClick={() => setCalMonthOffset(o => o + 1)} aria-label="Mes siguiente" className="w-9 h-9 flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-500 text-lg">›</button>
            </div>
            <div className="grid grid-cols-7 gap-0.5 mb-1">
              {DAYS_SHORT.map((d, i) => (
                <div key={d} className={`text-center text-xs font-medium py-1 ${i === 0 ? 'text-purple-400' : 'text-slate-400'}`}>{d}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-0.5">
              {Array.from({ length: calFirstDay }).map((_, i) => <div key={'e-' + i} />)}
              {Array.from({ length: calDaysInMonth }).map((_, i) => {
                const day = i + 1
                const dateStr = getDateStr(day)
                const { mine, others } = getDayReservations(dateStr)
                const isToday = dateStr === todayStr
                const isDom = new Date(dateStr + 'T12:00:00').getDay() === 0
                return (
                  <div key={dateStr} className={`rounded-lg p-1 min-h-12 min-w-0 flex flex-col ${isToday ? 'bg-blue-50 border border-blue-200' : isDom ? 'bg-purple-50' : 'bg-slate-50'}`}>
                    <span className={`text-xs font-semibold mb-0.5 ${isToday ? 'text-blue-600' : isDom ? 'text-purple-500' : 'text-slate-500'}`}>{day}</span>
                    <div className="flex flex-col gap-0.5">
                      {mine.map(r => (
                        <div key={r.id} className={`w-full h-2 rounded-full ${slotDot[r.slot]}`} title={SLOTS[r.slot as keyof typeof SLOTS].label} />
                      ))}
                      {others.map((r, i) => (
                        <div key={i} className="w-full h-2 rounded-full bg-slate-300 flex items-center">
                          <div className={`w-2 h-2 rounded-full flex-shrink-0 ${r.slot === 'morning' ? 'bg-blue-400' : r.slot === 'afternoon' ? 'bg-green-400' : 'bg-amber-400'}`} />
                        </div>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
            <div className="flex flex-wrap gap-3 mt-4 text-xs text-slate-400">
              <span><span className="inline-block w-2 h-2 rounded-full bg-blue-400 mr-1" />Mañana (tuyo)</span>
              <span><span className="inline-block w-2 h-2 rounded-full bg-green-400 mr-1" />Tarde (tuyo)</span>
              <span><span className="inline-block w-2 h-2 rounded-full bg-amber-400 mr-1" />Noche (tuyo)</span>
              <span><span className="inline-block w-2 h-2 rounded-full bg-slate-300 mr-1" />Ocupado por otro</span>
            </div>
          </div>
        )}

        {/* ── FACTURACIÓN ── */}
        {portalTab === 'facturacion' && (
          <div className="bg-white rounded-2xl border border-slate-200 p-3 sm:p-4">
            <div className="mb-4">
              <h3 className="font-semibold text-slate-700">Resumen de facturación</h3>
              {contract && (
                <div className="mt-2">
                  <div className="flex flex-wrap gap-1 mb-1">
                    {[1,2,3].map(m => {
                      const isCurrentM = currentContractMonth === m
                      const isSelected = selectedContractMonth === m
                      return (
                        <button key={m} onClick={() => setSelectedContractMonth(m)}
                          className={`text-xs px-2.5 py-1 rounded-full border transition-all whitespace-nowrap ${isSelected ? 'bg-blue-600 text-white border-blue-600' : 'border-slate-200 text-slate-500 hover:border-blue-300'}`}>
                          Mes {m}/3 {isCurrentM ? '●' : ''}
                        </button>
                      )
                    })}
                  </div>
                  <p className="text-xs text-slate-400">
                    {new Date(contract[`month${selectedContractMonth}_start`] + 'T12:00:00').toLocaleDateString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric' })} → {new Date(contract[`month${selectedContractMonth}_end`] + 'T12:00:00').toLocaleDateString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric' })}
                  </p>
                </div>
              )}
              {!contract && <p className="text-xs text-slate-400 mt-0.5">Mes en curso · IVA 13%</p>}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3 mb-5">
              <div className="bg-slate-50 rounded-xl p-3 min-w-0"><div className="text-xs text-slate-400 mb-1">Neto</div><div className="text-lg font-semibold text-slate-700 truncate">{fmt$(totalNeto)}</div></div>
              <div className="bg-slate-50 rounded-xl p-3 min-w-0"><div className="text-xs text-slate-400 mb-1">IVA 13%</div><div className="text-lg font-semibold text-slate-500 truncate">{fmt$(totalIva)}</div></div>
              <div className="bg-blue-600 rounded-xl p-3 min-w-0 col-span-2 sm:col-span-1 flex sm:block items-center justify-between"><div className="text-xs text-blue-200 sm:mb-1">Total con IVA</div><div className="text-xl sm:text-lg font-semibold text-white truncate">{fmt$(totalConIva)}</div></div>
            </div>
            <div className="border border-slate-100 rounded-xl overflow-hidden mb-4">
              <BillHeader />
              <BillLine label={`Paquete ${pkg.label}`} sub={`${pkg.dayBlocks} día + ${pkg.nightBlocks} noche/domingo`} neto={baseNeto} iva={baseIva}>
                <span className={`mt-1.5 inline-block text-xs px-2 py-0.5 rounded-full font-medium ${pkgStatus === 'pagado' ? 'bg-green-50 text-green-600' : 'bg-amber-50 text-amber-600'}`}>
                  {pkgStatus === 'pagado' ? '✓ Pagado' : '⏳ Pendiente de pago'}
                </span>
              </BillLine>
              {extraReservations.filter(r => r.slot === 'night' && !isSunday(r.date)).length > 0 && (
                <BillLine label="Noches extra" sub={`${extraReservations.filter(r => r.slot === 'night' && !isSunday(r.date)).length} × ${fmt$(client.night_price)}`} neto={nightNeto} iva={nightIva}
                  details={extraReservations.filter(r => r.slot === 'night' && !isSunday(r.date)).map(r => (
                    <StatusRow key={r.id} date={r.date} status={chargeStatusLabel(r.chargeStatus)} />
                  ))} />
              )}
              {extraReservations.filter(r => isSunday(r.date)).length > 0 && (
                <BillLine label="Domingos" sub={`${extraReservations.filter(r => isSunday(r.date)).length} × ${fmt$(client.sunday_price || 25)}`} neto={sundayNeto} iva={sundayIva}
                  details={extraReservations.filter(r => isSunday(r.date)).map(r => (
                    <StatusRow key={r.id} date={r.date} status={chargeStatusLabel(r.chargeStatus)} />
                  ))} />
              )}
              {extraBlocksCount > 0 && (
                <BillLine label="Bloques extra" sub={`${extraBlocksCount} × ${fmt$(extraBlockPrice)}`} neto={extraBlockNeto} iva={extraBlockNeto * 0.13}
                  details={monthReservations.filter(r => countsAgainstQuota(r.date, r.slot)).slice(total).map(r => (
                    <StatusRow key={r.id} date={r.date} status={chargeStatusLabel((r as any).charge_status || 'programado')} />
                  ))} />
              )}
              <BillLine total label="Total mes" neto={totalNeto} iva={totalIva} />
            </div>
            {client.deposit_amount > 0 && depStatus && (
              <div className={`rounded-xl border p-3 ${client.deposit_status === 'pagado' ? 'border-green-100 bg-green-50' : client.deposit_status === 'devuelto' ? 'border-blue-100 bg-blue-50' : client.deposit_status === 'retenido' ? 'border-red-100 bg-red-50' : 'border-amber-100 bg-amber-50'}`}>
                <div className="flex items-center gap-3">
                  <span className="text-2xl flex-shrink-0">🔒</span>
                  <div className="flex-1 min-w-0">
                    <div className="font-medium text-sm">Depósito de garantía</div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {client.deposit_status === 'pendiente' && 'Pendiente de pago — comunícate con tu administrador.'}
                      {client.deposit_status === 'pagado' && `Pagado el ${client.deposit_date ? new Date(client.deposit_date + 'T12:00:00').toLocaleDateString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—'} · Se devuelve al finalizar el contrato mínimo de 3 meses.`}
                      {client.deposit_status === 'devuelto' && 'Depósito devuelto. ¡Gracias por tu estadía!'}
                      {client.deposit_status === 'retenido' && 'Depósito retenido por no cumplir el contrato mínimo de 3 meses.'}
                    </div>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <div className="font-semibold text-sm whitespace-nowrap">{fmt$(client.deposit_amount)}</div>
                    <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${depStatus.color}`}>{depStatus.label}</span>
                  </div>
                </div>
              </div>
            )}
            <p className="text-xs text-slate-300 text-center mt-4">Este resumen es informativo. Tu administrador emitirá la factura oficial.</p>
          </div>
        )}

      </div>
    </div>
  )
}

function currentContractMonthOf(ct: any): number | null {
  const t = new Date()
  for (const m of [1, 2, 3]) {
    if (t >= new Date(ct[`month${m}_start`] + 'T00:00:00') && t <= new Date(ct[`month${m}_end`] + 'T23:59:59')) return m
  }
  return null
}

function StatusRow({ date, status }: { date: string; status: { label: string; color: string } }) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="text-slate-400">{new Date(date + 'T12:00:00').toLocaleDateString('es-SV', { weekday: 'short', day: '2-digit', month: '2-digit' })}</span>
      <span className="flex-1" />
      <span className={`px-2 py-0.5 rounded-full font-medium whitespace-nowrap ${status.color}`}>{status.label}</span>
    </div>
  )
}
