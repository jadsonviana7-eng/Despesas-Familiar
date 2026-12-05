import { useState, useEffect, useMemo } from 'react'
import { db } from './firebase'
import {
  collection, addDoc, updateDoc, deleteDoc,
  doc, query, where, onSnapshot, orderBy, Timestamp, writeBatch
} from 'firebase/firestore'
import { CategoriesProvider, useCategories } from './CategoriesContext'
import { ThemeProvider, useTheme } from './ThemeContext'
import { ConfirmProvider, useConfirm } from './ConfirmContext'
import TransactionModal from './components/TransactionModal'
import ConstructionTransactionModal from './components/ConstructionTransactionModal'
import LoginScreen from './components/LoginScreen'
import MonthPicker from './components/MonthPicker'
import Summary from './components/Summary'
import CategoryCharts from './components/CategoryCharts'
import TransactionList from './components/TransactionList'
import SettingsPage from './components/SettingsPage'
import ReportsPage from './components/ReportsPage'
import ReceiptsPage from './components/ReceiptsPage'
import ImportReceiptModal from './components/ImportReceiptModal'
import DueBillsAlertModal from './components/DueBillsAlertModal'
import OpenFinancePage from './components/OpenFinancePage'
import PayBillModal from './components/PayBillModal'
import Sidebar from './components/Sidebar'
import FirestorePermissionAlert from './components/FirestorePermissionAlert'
import { checkOpenFinanceStatus } from './utils/openFinance'
import './App.css'

const FILTER_OPTIONS = [
  { key: 'all', label: 'Tudo' },
  { key: 'receita', label: 'Receitas' },
  { key: 'despesa', label: 'Despesas' },
  { key: 'pago', label: 'Pagas' },
  { key: 'pendente', label: 'Pendentes' },
  { key: 'atrasado', label: 'Atrasadas' },
]

function FinanceApp() {
  const today = new Date()
  const [currentYear, setCurrentYear] = useState(today.getFullYear())
  const [currentMonth, setCurrentMonth] = useState(today.getMonth())
  const [transactions, setTransactions] = useState([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState('all')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState(null)
  const [monthPickerOpen, setMonthPickerOpen] = useState(false)
  const [activeView, setActiveView] = useState('dashboard') // 'dashboard' | 'banks' | 'receipts' | 'reports' | 'settings'
  const [receiptModalOpen, setReceiptModalOpen] = useState(false)
  const [payBillTarget, setPayBillTarget] = useState(null)
  const [ofPaymentsEnabled, setOfPaymentsEnabled] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try { return localStorage.getItem('fin_sidebar_collapsed') === 'true' } catch { return false }
  })
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [totalConstruction, setTotalConstruction] = useState(0)
  const [previousBalance, setPreviousBalance] = useState(0)
  const [dueTodayBills, setDueTodayBills] = useState([])
  const [dueTomorrowBills, setDueTomorrowBills] = useState([])
  const [dueAlertOpen, setDueAlertOpen] = useState(false)

  const { currentAccount, setCurrentAccount } = useCategories()
  const { theme, toggleTheme } = useTheme()
  const { confirmDelete } = useConfirm()
  const [users, setUsers] = useState([])
  const [currentUser, setCurrentUser] = useState(null)
  const [userDropdownOpen, setUserDropdownOpen] = useState(false)
  const [userAuthLoading, setUserAuthLoading] = useState(true)
  const [permissionDenied, setPermissionDenied] = useState(false)

  // Verifica se Iniciação de Pagamentos Open Finance (Pluggy ITP) está habilitada no backend
  useEffect(() => {
    checkOpenFinanceStatus().then((st) => {
      setOfPaymentsEnabled(Boolean(st?.paymentsEnabled))
    }).catch(() => {})
  }, [])

  // Escuta usuários em tempo real
  useEffect(() => {
    const q = query(collection(db, 'users'), orderBy('createdAt', 'desc'))
    const unsub = onSnapshot(q, (snapshot) => {
      const list = snapshot.docs.map(d => ({ id: d.id, ...d.data() }))
      setUsers(list)
      
      const savedUserId = localStorage.getItem('fin_current_user_id')
      const found = list.find(u => u.id === savedUserId)
      if (found) {
        setCurrentUser(found)
      } else {
        setCurrentUser(null)
      }
      setUserAuthLoading(false)
    }, (err) => {
      console.error(err)
      if (err.code === 'permission-denied' || err.message?.includes('permission')) {
        setPermissionDenied(true)
      }
      setUserAuthLoading(false)
    })
    return () => unsub()
  }, [])

  useEffect(() => {
    if (currentAccount !== 'construcao') return
    const q = query(collection(db, 'transactions'))
    const unsub = onSnapshot(q, (snapshot) => {
      let sum = 0
      snapshot.docs.forEach(d => {
        const data = d.data()
        if (data.account === 'construcao' && data.type === 'despesa') {
          if (filter === 'all' || data.category === filter) {
            sum += (data.value || 0)
          }
        }
      })
      setTotalConstruction(sum)
    }, (err) => {
      console.error(err)
      if (err.code === 'permission-denied' || err.message?.includes('permission')) {
        setPermissionDenied(true)
      }
    })
    return () => unsub()
  }, [currentAccount, filter])

  const activeUser = useMemo(() => {
    return currentUser || {
      username: 'Usuário Padrão',
      email: 'admin@financas.com',
      profile: 'Administrador',
      photo: ''
    }
  }, [currentUser])

  // Escuta contas pendentes vencendo HOJE ou AMANHÃ (em 1 dia) para o popup de alerta
  useEffect(() => {
    if (!currentUser) return
    const now = new Date()
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0)
    const endToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999)
    const endTomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 23, 59, 59, 999)

    const q = query(
      collection(db, 'transactions'),
      where('dueDate', '>=', Timestamp.fromDate(startToday)),
      where('dueDate', '<=', Timestamp.fromDate(endTomorrow)),
      orderBy('dueDate', 'asc')
    )

    const unsub = onSnapshot(q, (snapshot) => {
      const todayList = []
      const tomorrowList = []

      snapshot.docs.forEach(d => {
        const data = { id: d.id, ...d.data() }
        if (data.type !== 'despesa' || data.status === 'pago') return
        const due = data.dueDate?.toDate ? data.dueDate.toDate() : new Date(data.dueDate)
        if (due <= endToday) {
          todayList.push(data)
        } else {
          tomorrowList.push(data)
        }
      })

      setDueTodayBills(todayList)
      setDueTomorrowBills(tomorrowList)

      if (todayList.length + tomorrowList.length > 0) {
        const todayKey = `fin_due_alert_seen_${now.toISOString().slice(0, 10)}`
        try {
          if (!sessionStorage.getItem(todayKey)) {
            setDueAlertOpen(true)
            sessionStorage.setItem(todayKey, '1')
          }
        } catch {
          setDueAlertOpen(true)
        }
      }
    }, (err) => {
      console.error('Erro ao monitorar contas a vencer:', err)
    })

    return () => unsub()
  }, [currentUser])

  // Calcula o saldo acumulado de todos os meses anteriores ao mês selecionado (conta Pessoal)
  useEffect(() => {
    if (showAll || currentAccount !== 'pessoal') {
      setPreviousBalance(0)
      return
    }
    const startOfMonth = new Date(currentYear, currentMonth, 1, 0, 0, 0, 0)
    const q = query(
      collection(db, 'transactions'),
      where('dueDate', '<', Timestamp.fromDate(startOfMonth))
    )
    const unsub = onSnapshot(q, (snapshot) => {
      let acc = 0
      snapshot.docs.forEach(d => {
        const data = d.data()
        const isPessoal = !data.account || data.account === 'pessoal'
        if (!isPessoal) return
        const val = Number(data.value) || 0
        if (data.type === 'receita') acc += val
        else if (data.type === 'despesa') acc -= val
      })
      setPreviousBalance(Math.round(acc * 100) / 100)
    }, (err) => {
      console.error('Erro ao calcular saldo anterior:', err)
    })
    return () => unsub()
  }, [currentYear, currentMonth, currentAccount, showAll])

  useEffect(() => {
    let q;
    if (showAll) {
      q = query(
        collection(db, 'transactions'),
        orderBy('dueDate', 'asc')
      )
    } else {
      const start = new Date(currentYear, currentMonth, 1)
      const end = new Date(currentYear, currentMonth + 1, 0, 23, 59, 59)
      q = query(
        collection(db, 'transactions'),
        where('dueDate', '>=', Timestamp.fromDate(start)),
        where('dueDate', '<=', Timestamp.fromDate(end)),
        orderBy('dueDate', 'asc')
      )
    }

    const unsub = onSnapshot(q, (snapshot) => {
      setTransactions(snapshot.docs.map(d => ({ id: d.id, ...d.data() })))
      setLoading(false)
    }, (err) => {
      console.error(err)
      if (err.code === 'permission-denied' || err.message?.includes('permission')) {
        setPermissionDenied(true)
      }
      setLoading(false)
    })
    return () => unsub()
  }, [currentYear, currentMonth, showAll])

  // Filtra transações por conta e enriquece com status de atraso
  const enriched = useMemo(() => {
    const now = new Date()
    return transactions
      .filter(t => {
        if (currentAccount === 'pessoal') {
          return !t.account || t.account === 'pessoal'
        }
        return t.account === currentAccount
      })
      .map(t => {
        if (t.status === 'pago') return t
        const due = t.dueDate?.toDate ? t.dueDate.toDate() : new Date(t.dueDate)
        return { ...t, computedStatus: due < now ? 'atrasado' : 'pendente' }
      })
  }, [transactions, currentAccount])

  const filtered = useMemo(() => {
    if (filter === 'all') return enriched
    if (filter === 'receita') return enriched.filter(t => t.type === 'receita')
    if (filter === 'despesa') return enriched.filter(t => t.type === 'despesa')
    if (filter === 'pago') return enriched.filter(t => t.status === 'pago')
    if (filter === 'pendente') return enriched.filter(t => (t.computedStatus || t.status) === 'pendente')
    if (filter === 'atrasado') return enriched.filter(t => (t.computedStatus || t.status) === 'atrasado')
    return enriched.filter(t => t.category === filter)
  }, [enriched, filter])

  const navigateMonth = (dir) => {
    let m = currentMonth + dir
    let y = currentYear
    if (m > 11) { m = 0; y++ }
    if (m < 0) { m = 11; y-- }
    setCurrentMonth(m); setCurrentYear(y)
  }

  const handleSave = async (data) => {
    const targetAccount = currentAccount
    if (data.installments > 1) {
      const promises = []
      for (let i = 0; i < data.installments; i++) {
        const dueDate = new Date(data.dueDate.toDate())
        dueDate.setMonth(dueDate.getMonth() + i)
        promises.push(addDoc(collection(db, 'transactions'), {
          ...data,
          account: targetAccount,
          dueDate: Timestamp.fromDate(dueDate),
          installmentNum: i + 1, installmentTotal: data.installments,
          installments: 1, status: 'pendente', createdAt: Timestamp.now()
        }))
      }
      await Promise.all(promises)
    } else if (editing) {
      const { id, computedStatus, ...rest } = data
      await updateDoc(doc(db, 'transactions', editing.id), {
        ...rest,
        account: editing.account || targetAccount
      })
    } else {
      await addDoc(collection(db, 'transactions'), {
        ...data,
        account: targetAccount,
        createdAt: Timestamp.now()
      })
    }
    setModalOpen(false); setEditing(null)
  }

  const handleDelete = async (id) => {
    if (activeUser?.profile !== 'Administrador') {
      alert('Permissão negada: apenas usuários com perfil de Administrador podem excluir lançamentos.')
      return
    }
    const target = transactions.find(t => t.id === id)
    const itemVal = target?.value != null
      ? `R$ ${Number(target.value).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : ''

    await confirmDelete({
      title: 'Excluir lançamento',
      description: 'Este lançamento será removido permanentemente do seu controle financeiro.',
      itemName: target?.description || 'Lançamento selecionado',
      itemMeta: [target?.category, itemVal].filter(Boolean).join(' • '),
      confirmLabel: 'Excluir lançamento',
      onConfirm: async () => {
        try {
          await deleteDoc(doc(db, 'transactions', id))
        } catch (err) {
          console.error('Erro ao excluir lançamento:', err)
          if (err.code === 'permission-denied' || err.message?.includes('permission')) {
            setPermissionDenied(true)
          } else {
            alert('Erro ao excluir lançamento do banco de dados.')
          }
        }
      }
    })
  }

  const handleMarkPaid = async (t) => {
    await updateDoc(doc(db, 'transactions', t.id), {
      status: 'pago', paymentDate: Timestamp.now()
    })
  }

  const handleImportReceiptBatch = async (payload) => {
    const dueTs = Timestamp.fromDate(new Date(`${payload.data}T12:00:00`))
    const payTs = payload.status === 'pago' ? dueTs : null
    const receiptId = `rec_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const nowTs = Timestamp.now()

    if (payload.modo === 'itens' && payload.itens.length > 0) {
      // Usa writeBatch em blocos de até 400 docs para importar rápido (ex: 152+ itens)
      const CHUNK_SIZE = 400
      for (let i = 0; i < payload.itens.length; i += CHUNK_SIZE) {
        const chunk = payload.itens.slice(i, i + CHUNK_SIZE)
        const batch = writeBatch(db)
        chunk.forEach((item, idx) => {
          const ref = doc(collection(db, 'transactions'))
          batch.set(ref, {
            account: payload.account,
            type: 'despesa',
            description: item.descricao,
            category: item.categoria || payload.categoriaPadrao || 'Outros',
            qtd: item.quantidade,
            unidade: item.unidade || 'UN',
            valorUnit: item.valorUnitario,
            desconto: item.desconto || 0,
            valorBruto: item.valorBruto,
            value: item.valorTotal,
            storeName: payload.storeName,
            cnpj: payload.cnpj || '',
            numeroNota: payload.numeroNota || '',
            serie: payload.serie || '',
            chaveAcesso: payload.chaveAcesso || '',
            origem: payload.origem || 'qr',
            receiptId,
            receiptDate: payload.data,
            receiptTotal: payload.valorTotalNota,
            receiptDiscount: payload.descontoTotal || 0,
            receiptItemIndex: i + idx + 1,
            dueDate: dueTs,
            paymentDate: payTs,
            status: payload.status,
            installments: 1,
            createdBy: activeUser?.username || 'Usuário',
            createdAt: nowTs
          })
        })
        await batch.commit()
      }
    } else {
      await addDoc(collection(db, 'transactions'), {
        account: payload.account,
        type: 'despesa',
        description: `${payload.storeName}${payload.numeroNota ? ` - NF ${payload.numeroNota}` : ''}`,
        category: payload.categoriaPadrao || 'Outros',
        value: payload.valorTotalNota,
        storeName: payload.storeName,
        cnpj: payload.cnpj || '',
        numeroNota: payload.numeroNota || '',
        serie: payload.serie || '',
        chaveAcesso: payload.chaveAcesso || '',
        origem: payload.origem || 'qr',
        receiptId,
        receiptDate: payload.data,
        receiptTotal: payload.valorTotalNota,
        receiptDiscount: payload.descontoTotal || 0,
        receiptConsolidated: true,
        receiptItems: payload.itens || [],
        dueDate: dueTs,
        paymentDate: payTs,
        status: payload.status,
        installments: 1,
        createdBy: activeUser?.username || 'Usuário',
        createdAt: nowTs
      })
    }
  }

  const monthLabel = new Date(currentYear, currentMonth, 1)
    .toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })

  if (userAuthLoading) {
    return (
      <div className="loading-screen">
        <i className="ti ti-loader loading-spinner" aria-hidden="true" />
        <span>Carregando...</span>
      </div>
    )
  }

  if (!currentUser) {
    return (
      <LoginScreen 
        onLogin={(user) => {
          setCurrentUser(user)
          localStorage.setItem('fin_current_user_id', user.id)
        }} 
      />
    )
  }

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed(prev => {
      const next = !prev
      try { localStorage.setItem('fin_sidebar_collapsed', String(next)) } catch {}
      return next
    })
  }

  const handleLogout = () => {
    setCurrentUser(null)
    localStorage.removeItem('fin_current_user_id')
    setUserDropdownOpen(false)
    setMobileNavOpen(false)
  }

  const pageTitle = activeView === 'settings'
    ? 'Configurações'
    : activeView === 'reports'
      ? 'Relatórios'
      : activeView === 'receipts'
        ? 'Cupons & Comparador'
        : activeView === 'banks'
          ? 'Bancos & Faturas'
          : currentAccount === 'construcao'
            ? 'Construção'
            : 'Finanças Pessoais'

  const pageSubtitle = activeView === 'settings'
    ? 'Preferências do sistema'
    : activeView === 'reports'
      ? 'Impressão & Exportação PDF'
      : activeView === 'receipts'
        ? 'Compras item a item & preços'
        : activeView === 'banks'
          ? 'Open Finance Brasil'
          : 'Painel financeiro'

  return (
    <div className={`app-shell${sidebarCollapsed ? ' sidebar-is-collapsed' : ''}`}>
      <Sidebar
        currentAccount={currentAccount}
        activeView={activeView}
        activeUser={activeUser}
        theme={theme}
        collapsed={sidebarCollapsed}
        mobileOpen={mobileNavOpen}
        onToggleCollapse={toggleSidebarCollapsed}
        onCloseMobile={() => setMobileNavOpen(false)}
        onSelectAccount={(acc) => { setCurrentAccount(acc); setActiveView('dashboard') }}
        onOpenBanks={() => setActiveView('banks')}
        onOpenReceipts={() => setActiveView('receipts')}
        onOpenImportReceipt={() => setReceiptModalOpen(true)}
        onOpenReports={() => setActiveView('reports')}
        onOpenSettings={() => setActiveView('settings')}
        onNewTransaction={() => {
          if (activeView !== 'dashboard') setActiveView('dashboard')
          setEditing(null)
          setModalOpen(true)
        }}
        onToggleTheme={toggleTheme}
        onLogout={handleLogout}
      />

      <main className="app-main">
        <div className="app">
          {permissionDenied && (
            <FirestorePermissionAlert onClose={() => setPermissionDenied(false)} />
          )}
          <header className="top-bar no-print">
            <div className="top-bar-left">
              <div className="logo">
                <span className="logo-mark mobile-only-logo">
                  <i
                    className={
                      activeView === 'settings'
                        ? 'ti ti-settings'
                        : activeView === 'reports'
                          ? 'ti ti-file-analytics'
                          : activeView === 'banks'
                            ? 'ti ti-building-bank'
                            : currentAccount === 'construcao'
                              ? 'ti ti-hammer'
                              : 'ti ti-wallet'
                    }
                    aria-hidden="true"
                  />
                </span>
                <div className="logo-text-wrap">
                  <span className="topbar-page-title">{pageTitle}</span>
                  <span className="logo-account-tag">{pageSubtitle}</span>
                </div>
              </div>
            </div>

            {activeView === 'dashboard' && (
              <div className="month-nav">
                <button className="nav-btn" onClick={() => navigateMonth(-1)} aria-label="Mês anterior" disabled={showAll}>
                  <i className="ti ti-chevron-left" aria-hidden="true" />
                </button>
                <button className="month-label" onClick={() => !showAll && setMonthPickerOpen(true)} disabled={showAll}>
                  {showAll ? 'Todos os Meses' : monthLabel}
                </button>
                <button className="nav-btn" onClick={() => navigateMonth(1)} aria-label="Próximo mês" disabled={showAll}>
                  <i className="ti ti-chevron-right" aria-hidden="true" />
                </button>
              </div>
            )}

            <div className="top-bar-right">
              <button
                type="button"
                className={`alert-bell-btn${
                  dueTodayBills.length > 0
                    ? ' has-urgent'
                    : dueTomorrowBills.length > 0
                      ? ' has-warning'
                      : ''
                }`}
                onClick={() => setDueAlertOpen(true)}
                aria-label="Alertas de contas a vencer"
                title={
                  dueTodayBills.length + dueTomorrowBills.length > 0
                    ? `${dueTodayBills.length} vencendo hoje · ${dueTomorrowBills.length} amanhã`
                    : 'Nenhuma conta vencendo hoje ou amanhã'
                }
              >
                <i
                  className={dueTodayBills.length + dueTomorrowBills.length > 0 ? 'ti ti-bell-ringing' : 'ti ti-bell'}
                  aria-hidden="true"
                />
                {dueTodayBills.length + dueTomorrowBills.length > 0 && (
                  <span className="alert-bell-badge">
                    {dueTodayBills.length + dueTomorrowBills.length}
                  </span>
                )}
              </button>

              <button
                className="theme-toggle-btn"
                onClick={toggleTheme}
                aria-label={theme === 'dark' ? 'Ativar modo claro' : 'Ativar modo escuro'}
                title={theme === 'dark' ? 'Modo claro' : 'Modo escuro'}
              >
                <i className={theme === 'dark' ? 'ti ti-sun' : 'ti ti-moon'} aria-hidden="true" />
              </button>

              <div
                className="user-profile-header"
                onClick={() => setUserDropdownOpen(!userDropdownOpen)}
                role="button"
                tabIndex={0}
                aria-label="Menu do usuário"
                aria-expanded={userDropdownOpen}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    setUserDropdownOpen(!userDropdownOpen)
                  }
                }}
              >
                {activeUser.photo ? (
                  <img src={activeUser.photo} alt={activeUser.username} className="header-avatar" />
                ) : (
                  <div className="header-avatar-placeholder">
                    {activeUser.username ? activeUser.username.charAt(0) : 'U'}
                  </div>
                )}
              </div>

              {userDropdownOpen && (
                <>
                  <div className="user-dropdown-backdrop" onClick={() => setUserDropdownOpen(false)} />
                  <div className="user-dropdown" role="menu">
                    <div className="user-dropdown-info">
                      <span className="dropdown-username">{activeUser.username}</span>
                      <span className="dropdown-email">{activeUser.email}</span>
                      <span className={`user-badge ${(activeUser.profile || '').toLowerCase()}`}>
                        {activeUser.profile}
                      </span>
                    </div>

                    <div
                      className="user-dropdown-opt"
                      onClick={() => { setActiveView('banks'); setUserDropdownOpen(false) }}
                    >
                      <i className="ti ti-building-bank" aria-hidden="true" />
                      <span>Bancos & Faturas</span>
                    </div>

                    <div
                      className="user-dropdown-opt"
                      onClick={() => { setActiveView('reports'); setUserDropdownOpen(false) }}
                    >
                      <i className="ti ti-file-analytics" aria-hidden="true" />
                      <span>Relatórios</span>
                    </div>

                    <div
                      className="user-dropdown-opt settings-opt"
                      onClick={() => { setActiveView('settings'); setUserDropdownOpen(false) }}
                    >
                      <i className="ti ti-settings" aria-hidden="true" />
                      <span>Configurações</span>
                    </div>

                    <div className="dropdown-divider" />

                    <div
                      className="user-dropdown-opt logout-opt"
                      onClick={handleLogout}
                    >
                      <i className="ti ti-logout" aria-hidden="true" />
                      <span>Sair</span>
                    </div>
                  </div>
                </>
              )}
            </div>
          </header>

          {activeView === 'settings' ? (
            <SettingsPage activeUser={activeUser} onBack={() => setActiveView('dashboard')} />
          ) : activeView === 'reports' ? (
            <ReportsPage
              activeUser={activeUser}
              defaultAccount={currentAccount}
              onBack={() => setActiveView('dashboard')}
            />
          ) : activeView === 'receipts' ? (
            <ReceiptsPage
              isAdmin={activeUser?.profile === 'Administrador'}
              onOpenImport={() => setReceiptModalOpen(true)}
              onBack={() => setActiveView('dashboard')}
              onPermissionDenied={() => setPermissionDenied(true)}
            />
          ) : activeView === 'banks' ? (
            <OpenFinancePage
              activeUser={activeUser}
              onOpenPayBill={(t) => setPayBillTarget(t)}
              onBack={() => setActiveView('dashboard')}
            />
          ) : (
            <>
              <Summary
                transactions={enriched}
                filteredTransactions={filtered}
                currentAccount={currentAccount}
                totalConstruction={totalConstruction}
                activeFilter={filter}
                previousBalance={previousBalance}
                showAll={showAll}
              />
              <CategoryCharts transactions={enriched} currentAccount={currentAccount} />

              <div className="filter-row">
                <div className="filter-pills">
                  {currentAccount === 'construcao' ? (
                    <>
                      <button className={`filter-btn${filter === 'all' ? ' active' : ''}`} onClick={() => setFilter('all')}>Tudo</button>
                      {Array.from(new Set(enriched.map(t => t.category).filter(Boolean))).map(cat => (
                        <button
                          key={cat}
                          className={`filter-btn${filter === cat ? ' active' : ''}`}
                          onClick={() => setFilter(cat)}
                        >{cat}</button>
                      ))}
                    </>
                  ) : (
                    FILTER_OPTIONS.map(f => (
                      <button
                        key={f.key}
                        className={`filter-btn${filter === f.key ? ' active' : ''}`}
                        onClick={() => setFilter(f.key)}
                      >{f.label}</button>
                    ))
                  )}
                </div>
                <label className="show-all-toggle">
                  <input
                    type="checkbox"
                    checked={showAll}
                    onChange={e => setShowAll(e.target.checked)}
                  />
                  Mostrar Tudo
                </label>
              </div>

              <TransactionList
                transactions={filtered}
                loading={loading}
                currentAccount={currentAccount}
                isAdmin={activeUser?.profile === 'Administrador'}
                onEdit={t => { setEditing(t); setModalOpen(true) }}
                onDelete={handleDelete}
                onMarkPaid={handleMarkPaid}
                onPayBill={t => setPayBillTarget(t)}
              />
            </>
          )}

          {modalOpen && (
            currentAccount === 'construcao' ? (
              <ConstructionTransactionModal
                initial={editing}
                currentMonth={currentMonth}
                currentYear={currentYear}
                onSave={handleSave}
                onClose={() => { setModalOpen(false); setEditing(null) }}
              />
            ) : (
              <TransactionModal
                initial={editing}
                currentMonth={currentMonth}
                currentYear={currentYear}
                onSave={handleSave}
                onClose={() => { setModalOpen(false); setEditing(null) }}
              />
            )
          )}

          {receiptModalOpen && (
            <ImportReceiptModal
              defaultAccount={currentAccount}
              onImportBatch={handleImportReceiptBatch}
              onClose={() => setReceiptModalOpen(false)}
            />
          )}

          {payBillTarget && (
            <PayBillModal
              transaction={payBillTarget}
              paymentsEnabled={ofPaymentsEnabled}
              onConfirmPaid={handleMarkPaid}
              onClose={() => setPayBillTarget(null)}
            />
          )}

          {dueAlertOpen && (
            <DueBillsAlertModal
              dueToday={dueTodayBills}
              dueTomorrow={dueTomorrowBills}
              onMarkPaid={handleMarkPaid}
              onViewPending={() => {
                setCurrentAccount('pessoal')
                setActiveView('dashboard')
                setFilter('pendente')
                setDueAlertOpen(false)
              }}
              onClose={() => setDueAlertOpen(false)}
            />
          )}

          {monthPickerOpen && (
            <MonthPicker
              year={currentYear} month={currentMonth}
              onSelect={(y, m) => { setCurrentYear(y); setCurrentMonth(m); setMonthPickerOpen(false) }}
              onClose={() => setMonthPickerOpen(false)}
            />
          )}

          {/* Botão de Lançamento Flutuante (foco em Mobile) */}
          {activeView === 'dashboard' && (
            <button
              className="fab-add-btn no-print"
              onClick={() => { setEditing(null); setModalOpen(true) }}
              aria-label="Novo lançamento"
            >
              <i className="ti ti-plus" aria-hidden="true" />
            </button>
          )}

          {/* Menu Fixo Inferior (Apenas Mobile) com botão Home centralizado */}
          <nav className="mobile-bottom-nav no-print" aria-label="Navegação inferior mobile">
            <button
              type="button"
              className={`mbn-btn${mobileNavOpen ? ' active' : ''}`}
              aria-label="Abrir menu de navegação"
              aria-expanded={mobileNavOpen}
              aria-controls="app-sidebar"
              onClick={() => setMobileNavOpen(true)}
            >
              <i className="ti ti-menu-2" aria-hidden="true" />
              <span>Menu</span>
            </button>

            <button
              type="button"
              className={`mbn-btn${activeView === 'receipts' ? ' active' : ''}`}
              aria-current={activeView === 'receipts' ? 'page' : undefined}
              onClick={() => setActiveView('receipts')}
            >
              <i className="ti ti-receipt-2" aria-hidden="true" />
              <span>Cupons</span>
            </button>

            <button
              type="button"
              className={`mbn-home-btn${activeView === 'dashboard' && currentAccount === 'pessoal' ? ' active' : ''}`}
              aria-label="Início (Finanças Pessoais)"
              aria-current={activeView === 'dashboard' && currentAccount === 'pessoal' ? 'page' : undefined}
              onClick={() => { setCurrentAccount('pessoal'); setActiveView('dashboard') }}
            >
              <span className="mbn-home-circle">
                <i className="ti ti-home" aria-hidden="true" />
              </span>
              <span className="mbn-home-label">Home</span>
            </button>

            <button
              type="button"
              className={`mbn-btn${activeView === 'reports' ? ' active' : ''}`}
              aria-current={activeView === 'reports' ? 'page' : undefined}
              onClick={() => setActiveView('reports')}
            >
              <i className="ti ti-file-analytics" aria-hidden="true" />
              <span>Relatórios</span>
            </button>

            <button
              type="button"
              className={`mbn-btn${activeView === 'settings' ? ' active' : ''}`}
              aria-current={activeView === 'settings' ? 'page' : undefined}
              onClick={() => setActiveView('settings')}
            >
              <i className="ti ti-settings" aria-hidden="true" />
              <span>Config.</span>
            </button>
          </nav>
        </div>
      </main>
    </div>
  )
}

export default function App() {
  return (
    <ThemeProvider>
      <ConfirmProvider>
        <CategoriesProvider>
          <FinanceApp />
        </CategoriesProvider>
      </ConfirmProvider>
    </ThemeProvider>
  )
}
