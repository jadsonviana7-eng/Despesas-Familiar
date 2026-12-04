import { useState, useEffect, useRef } from 'react'
import { useCategories } from '../CategoriesContext'
import { useConfirm } from '../ConfirmContext'
import { db } from '../firebase'
import {
  collection, addDoc, updateDoc, deleteDoc,
  doc, query, onSnapshot, orderBy, Timestamp
} from 'firebase/firestore'
import ImageCropper from './ImageCropper'
import * as XLSX from 'xlsx'

const PALETTE = [
  '#D85A30', '#E8932A', '#BA7517', '#1D9E75', '#0F6E56',
  '#378ADD', '#185FA5', '#7F77DD', '#5C55C0', '#D4537E',
  '#993556', '#888780', '#4a4a48', '#2c7a4b', '#1a5fa8',
]

const ICONS = [
  'ti-home', 'ti-tools-kitchen-2', 'ti-car', 'ti-heart', 'ti-device-gamepad',
  'ti-school', 'ti-briefcase', 'ti-code', 'ti-trending-up', 'ti-dots',
  'ti-shopping-cart', 'ti-device-mobile', 'ti-plane', 'ti-music',
  'ti-building', 'ti-pig-money', 'ti-cash', 'ti-receipt', 'ti-gift',
  'ti-stethoscope', 'ti-dumbbell', 'ti-books', 'ti-coffee',
]

const TABS = [
  { key: 'despesa', label: 'Categorias de Despesa', shortLabel: 'Despesas', icon: 'ti-trending-down' },
  { key: 'receita', label: 'Categorias de Receita', shortLabel: 'Receitas', icon: 'ti-trending-up' },
  { key: 'usuarios', label: 'Usuários', shortLabel: 'Usuários', icon: 'ti-users' },
  { key: 'importar', label: 'Importar Planilha', shortLabel: 'Importar', icon: 'ti-upload' },
]

function CategoryForm({ initial, onSave, onCancel }) {
  const [name, setName] = useState(initial?.name || '')
  const [color, setColor] = useState(initial?.color || PALETTE[0])
  const [icon, setIcon] = useState(initial?.icon || 'ti-dots')

  const handleSave = () => {
    if (!name.trim()) return alert('Informe o nome da categoria.')
    onSave({ ...initial, name: name.trim(), color, icon })
  }

  return (
    <div className="cat-form">
      <div className="cat-form-title">{initial ? 'Editar categoria' : 'Nova categoria'}</div>

      <div className="cat-form-row">
        <div className="form-group">
          <label>Nome</label>
          <input
            type="text"
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder="Ex: Academia, Netflix..."
            autoFocus
          />
        </div>
        <div className="form-group">
          <label>Prévia</label>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0' }}>
            <span
              className="cat-icon-pill"
              style={{ background: `${color}1F`, color }}
            >
              <i className={`ti ${icon}`} aria-hidden="true" />
            </span>
            <span className="cat-preview-name">{name || 'Categoria'}</span>
          </div>
        </div>
      </div>

      <div className="form-group">
        <label>Cor</label>
        <div className="color-palette">
          {PALETTE.map(c => (
            <button
              key={c}
              type="button"
              className={`color-swatch${color === c ? ' selected' : ''}`}
              style={{ background: c }}
              onClick={() => setColor(c)}
              aria-label={`Cor ${c}`}
            />
          ))}
        </div>
      </div>

      <div className="form-group">
        <label>Ícone</label>
        <div className="icon-palette">
          {ICONS.map(ic => (
            <button
              key={ic}
              type="button"
              className={`icon-opt${icon === ic ? ' selected' : ''}`}
              onClick={() => setIcon(ic)}
              aria-label={ic}
            >
              <i className={`ti ${ic}`} aria-hidden="true" />
            </button>
          ))}
        </div>
      </div>

      <div className="cat-form-actions">
        <button type="button" className="btn-sm secondary" onClick={onCancel}>Cancelar</button>
        <button type="button" className="btn-sm primary" onClick={handleSave}>
          {initial ? 'Salvar' : 'Criar categoria'}
        </button>
      </div>
    </div>
  )
}

function CategorySection({ type, categories, isAdmin }) {
  const { addCategory, updateCategory, deleteCategory, currentAccount, setCurrentAccount } = useCategories()
  const { confirmDelete } = useConfirm()
  const [adding, setAdding] = useState(false)
  const [editingId, setEditingId] = useState(null)

  const handleSave = (cat) => {
    if (cat.id) { updateCategory(type, cat); setEditingId(null) }
    else { addCategory(type, cat); setAdding(false) }
  }

  const handleDelete = async (cat) => {
    if (!isAdmin) {
      alert('Permissão negada: apenas administradores podem excluir categorias.')
      return
    }
    await confirmDelete({
      title: 'Excluir categoria',
      description: 'A categoria será removida da lista. Os lançamentos já existentes não serão afetados.',
      itemName: cat.name,
      itemMeta: type === 'despesa' ? 'Categoria de Despesa' : 'Categoria de Receita',
      confirmLabel: 'Excluir categoria',
      onConfirm: async () => {
        await deleteCategory(type, cat.id)
        if (editingId === cat.id) setEditingId(null)
      }
    })
  }

  return (
    <div className="settings-section">
      <div className="settings-section-head">
        <div>
          <h2 className="settings-section-title">
            {type === 'despesa' ? 'Categorias de Despesa' : 'Categorias de Receita'}
          </h2>
          <p className="settings-section-desc">
            Personalize cores e ícones das categorias exibidas nos gráficos e lançamentos.
          </p>
        </div>

        <div className="settings-section-actions">
          <div className="account-switcher-pill" role="group" aria-label="Conta das categorias">
            <button
              type="button"
              className={`account-pill-btn${currentAccount === 'pessoal' ? ' active' : ''}`}
              onClick={() => setCurrentAccount('pessoal')}
            >
              <i className="ti ti-wallet" aria-hidden="true" /> Pessoal
            </button>
            <button
              type="button"
              className={`account-pill-btn${currentAccount === 'construcao' ? ' active' : ''}`}
              onClick={() => setCurrentAccount('construcao')}
            >
              <i className="ti ti-hammer" aria-hidden="true" /> Construção
            </button>
          </div>

          {!adding && (
            <button
              type="button"
              className="btn-sm primary"
              onClick={() => { setAdding(true); setEditingId(null) }}
            >
              <i className="ti ti-plus" aria-hidden="true" /> Nova categoria
            </button>
          )}
        </div>
      </div>

      {adding && (
        <div style={{ marginBottom: '1rem' }}>
          <CategoryForm
            onSave={handleSave}
            onCancel={() => setAdding(false)}
          />
        </div>
      )}

      {categories.length === 0 ? (
        <div className="empty-state">
          <i className="ti ti-category" aria-hidden="true" />
          Nenhuma categoria cadastrada nesta conta.
        </div>
      ) : (
        <div className="cat-list">
          {categories.map(cat => (
            <div key={cat.id}>
              {editingId === cat.id ? (
                <CategoryForm
                  initial={cat}
                  onSave={handleSave}
                  onCancel={() => setEditingId(null)}
                />
              ) : (
                <div className="cat-item">
                  <span
                    className="cat-icon-pill"
                    style={{ background: `${cat.color}1F`, color: cat.color }}
                  >
                    <i className={`ti ${cat.icon || 'ti-dots'}`} aria-hidden="true" />
                  </span>
                  <span className="cat-name">{cat.name}</span>
                  <span className="cat-dot-lg" style={{ background: cat.color }} />
                  <div className="cat-actions">
                    <button
                      type="button"
                      className="act-btn"
                      title="Editar"
                      onClick={() => { setEditingId(cat.id); setAdding(false) }}
                    >
                      <i className="ti ti-edit" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="act-btn danger"
                      title={isAdmin ? 'Excluir' : 'Apenas administradores podem excluir'}
                      onClick={() => handleDelete(cat)}
                      disabled={!isAdmin}
                    >
                      <i className="ti ti-trash" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function UserForm({ initial, onSave, onCancel }) {
  const [username, setUsername] = useState(initial?.username || '')
  const [profile, setProfile] = useState(initial?.profile || 'Administrador')
  const [email, setEmail] = useState(initial?.email || '')
  const [password, setPassword] = useState(initial?.password || '')
  const [photo, setPhoto] = useState(initial?.photo || '')

  const [saving, setSaving] = useState(false)
  const [cropperSrc, setCropperSrc] = useState(null)
  const fileInputRef = useRef(null)

  const handleFileChange = (e) => {
    const file = e.target.files[0]
    if (!file) return
    if (!file.type.startsWith('image/')) {
      alert('Por favor, selecione um arquivo de imagem válido.')
      return
    }
    const reader = new FileReader()
    reader.onload = () => setCropperSrc(reader.result)
    reader.readAsDataURL(file)
  }

  const handleCropped = (croppedBase64) => {
    setPhoto(croppedBase64)
    setCropperSrc(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const handleSave = async (e) => {
    e.preventDefault()
    if (!username.trim()) return alert('Informe o nome de usuário.')
    if (!email.trim()) return alert('Informe o e-mail.')
    if (!password.trim()) return alert('Informe a senha.')

    setSaving(true)
    try {
      const userData = {
        username: username.trim(),
        profile,
        email: email.trim(),
        password,
        photo,
        updatedAt: Timestamp.now()
      }

      if (initial?.id) {
        await updateDoc(doc(db, 'users', initial.id), userData)
      } else {
        await addDoc(collection(db, 'users'), {
          ...userData,
          createdAt: Timestamp.now()
        })
      }
      onSave()
    } catch (err) {
      alert('Erro ao salvar usuário: ' + err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="user-form" onSubmit={handleSave}>
      <div className="settings-section-head">
        <div>
          <h2 className="settings-section-title">
            {initial ? 'Editar Usuário' : 'Novo Usuário'}
          </h2>
          <p className="settings-section-desc">
            Defina nome, foto, perfil de acesso e credenciais do usuário.
          </p>
        </div>
        <button type="button" className="btn-sm secondary" onClick={onCancel} disabled={saving}>
          <i className="ti ti-arrow-left" aria-hidden="true" /> Voltar à lista
        </button>
      </div>

      <div className="avatar-upload-group">
        <label>Foto de Perfil</label>
        <div
          className={`avatar-uploader${photo ? ' has-img' : ''}`}
          onClick={() => fileInputRef.current?.click()}
        >
          {photo ? (
            <>
              <img src={photo} alt="Avatar Preview" className="avatar-preview" />
              <div className="avatar-hover-overlay">
                <i className="ti ti-camera" aria-hidden="true" />
                <span>Alterar</span>
              </div>
            </>
          ) : (
            <div className="avatar-placeholder-icon">
              <i className="ti ti-camera" aria-hidden="true" />
              <span>Adicionar Foto</span>
            </div>
          )}
        </div>
        {photo && (
          <button
            type="button"
            className="avatar-remove-btn"
            onClick={() => setPhoto('')}
          >
            Remover foto
          </button>
        )}
        <input
          type="file"
          ref={fileInputRef}
          onChange={handleFileChange}
          accept="image/*"
          style={{ display: 'none' }}
        />
      </div>

      <div className="form-row">
        <div className="form-group">
          <label>Nome de Usuário</label>
          <input
            type="text"
            value={username}
            onChange={e => setUsername(e.target.value)}
            placeholder="Ex: joao.silva"
            required
          />
        </div>

        <div className="form-group">
          <label>Perfil de Usuário</label>
          <select value={profile} onChange={e => setProfile(e.target.value)} required>
            <option value="Administrador">Administrador</option>
            <option value="Editor">Editor</option>
            <option value="Visualizador">Visualizador</option>
          </select>
        </div>

        <div className="form-group">
          <label>E-mail</label>
          <input
            type="email"
            value={email}
            onChange={e => setEmail(e.target.value)}
            placeholder="joao@exemplo.com"
            required
          />
        </div>

        <div className="form-group">
          <label>Senha</label>
          <input
            type="password"
            value={password}
            onChange={e => setPassword(e.target.value)}
            placeholder="Digite a senha"
            required
          />
        </div>
      </div>

      <div className="cat-form-actions" style={{ marginTop: 8 }}>
        <button type="button" className="btn-sm secondary" onClick={onCancel} disabled={saving}>
          Cancelar
        </button>
        <button type="submit" className="btn-sm primary" disabled={saving}>
          {saving ? 'Salvando...' : initial ? 'Salvar Alterações' : 'Criar Usuário'}
        </button>
      </div>

      {cropperSrc && (
        <ImageCropper
          src={cropperSrc}
          onCrop={handleCropped}
          onCancel={() => {
            setCropperSrc(null)
            if (fileInputRef.current) fileInputRef.current.value = ''
          }}
        />
      )}
    </form>
  )
}

function UserSection({ isAdmin }) {
  const { confirmDelete } = useConfirm()
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(true)
  const [formOpen, setFormOpen] = useState(false)
  const [editingUser, setEditingUser] = useState(null)

  useEffect(() => {
    const q = query(collection(db, 'users'), orderBy('createdAt', 'desc'))
    const unsub = onSnapshot(q, (snapshot) => {
      setUsers(snapshot.docs.map(d => ({ id: d.id, ...d.data() })))
      setLoading(false)
    }, (err) => {
      console.error(err)
      setLoading(false)
    })
    return () => unsub()
  }, [])

  const handleEdit = (user) => {
    setEditingUser(user)
    setFormOpen(true)
  }

  const handleDelete = async (user) => {
    if (!isAdmin) {
      alert('Permissão negada: apenas administradores podem excluir usuários.')
      return
    }
    await confirmDelete({
      title: 'Excluir usuário',
      description: 'O acesso deste usuário será removido permanentemente do sistema.',
      itemName: user.username,
      itemMeta: `${user.email} • ${user.profile}`,
      confirmLabel: 'Excluir usuário',
      onConfirm: async () => {
        try {
          await deleteDoc(doc(db, 'users', user.id))
        } catch (err) {
          alert('Erro ao excluir usuário: ' + err.message)
        }
      }
    })
  }

  if (formOpen) {
    return (
      <div className="settings-section">
        <UserForm
          initial={editingUser}
          onSave={() => { setFormOpen(false); setEditingUser(null) }}
          onCancel={() => { setFormOpen(false); setEditingUser(null) }}
        />
      </div>
    )
  }

  return (
    <div className="settings-section">
      <div className="settings-section-head">
        <div>
          <h2 className="settings-section-title">Usuários Cadastrados</h2>
          <p className="settings-section-desc">
            Gerencie quem tem acesso ao aplicativo e seus níveis de permissão.
          </p>
        </div>
        <button
          type="button"
          className="btn-sm primary"
          onClick={() => setFormOpen(true)}
        >
          <i className="ti ti-plus" aria-hidden="true" /> Novo Usuário
        </button>
      </div>

      {loading ? (
        <div className="empty-state">
          <i className="ti ti-loader loading-spinner" aria-hidden="true" />
          Carregando usuários...
        </div>
      ) : users.length === 0 ? (
        <div className="empty-state">
          <i className="ti ti-users" aria-hidden="true" />
          Nenhum usuário cadastrado.
        </div>
      ) : (
        <div className="users-list">
          {users.map(user => (
            <div key={user.id} className="user-item">
              {user.photo ? (
                <img src={user.photo} alt={user.username} className="user-avatar" />
              ) : (
                <div className="user-avatar-placeholder">
                  {user.username ? user.username.charAt(0) : 'U'}
                </div>
              )}
              <div className="user-info">
                <div className="user-name-row">
                  <span className="user-name">{user.username}</span>
                  <span className={`user-badge ${(user.profile || '').toLowerCase()}`}>
                    {user.profile}
                  </span>
                </div>
                <div className="user-email">{user.email}</div>
              </div>
              <div className="cat-actions">
                <button type="button" className="act-btn" title="Editar" onClick={() => handleEdit(user)}>
                  <i className="ti ti-edit" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="act-btn danger"
                  title={isAdmin ? 'Excluir' : 'Apenas administradores podem excluir'}
                  onClick={() => handleDelete(user)}
                  disabled={!isAdmin}
                >
                  <i className="ti ti-trash" aria-hidden="true" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function ImportSection() {
  const [importing, setImporting] = useState(false)
  const [geminiKey, setGeminiKey] = useState(() => {
    try { return localStorage.getItem('fin_gemini_api_key') || '' } catch { return '' }
  })
  const [keySaved, setKeySaved] = useState(false)
  const fileInputRef = useRef(null)

  const handleSaveGeminiKey = () => {
    try {
      const cleaned = geminiKey.trim()
      if (cleaned) localStorage.setItem('fin_gemini_api_key', cleaned)
      else localStorage.removeItem('fin_gemini_api_key')
      setKeySaved(true)
      setTimeout(() => setKeySaved(false), 2500)
    } catch {
      alert('Não foi possível salvar a chave no navegador.')
    }
  }

  const handleImport = (e) => {
    const file = e.target.files[0]
    if (!file) return
    setImporting(true)
    const reader = new FileReader()
    reader.onload = async (evt) => {
      try {
        const data = new Uint8Array(evt.target.result)
        const workbook = XLSX.read(data, { type: 'array' })
        const firstSheetName = workbook.SheetNames[0]
        const worksheet = workbook.Sheets[firstSheetName]
        const json = XLSX.utils.sheet_to_json(worksheet, { range: 1 })

        const promises = json.map(row => {
          if (!row['Data'] || !row['Descrição']) return Promise.resolve()

          let jsDate
          if (typeof row['Data'] === 'number') {
            jsDate = new Date(Math.round((row['Data'] - 25569) * 86400 * 1000))
          } else {
            jsDate = new Date(row['Data'])
          }

          if (isNaN(jsDate.getTime())) return Promise.resolve()

          const qtd = parseFloat(row['Qtd.'] || 1)
          const valorUnit = parseFloat((row['Valor Unit.'] || row['Valor Total'] || 0).toString().replace(',', '.'))
          const valorTotal = parseFloat((row['Valor Total'] || (qtd * valorUnit)).toString().replace(',', '.'))

          const tx = {
            account: 'construcao',
            type: 'despesa',
            category: 'Construção',
            description: row['Descrição'].toString(),
            qtd,
            valorUnit,
            value: valorTotal,
            dueDate: Timestamp.fromDate(jsDate),
            paymentDate: Timestamp.fromDate(jsDate),
            status: 'pago',
            installments: 1,
            createdAt: Timestamp.now()
          }
          return addDoc(collection(db, 'transactions'), tx)
        })

        await Promise.all(promises)
        alert('Dados importados com sucesso!')
      } catch (err) {
        alert('Erro ao importar: ' + err.message)
      } finally {
        setImporting(false)
        if (fileInputRef.current) fileInputRef.current.value = ''
      }
    }
    reader.readAsArrayBuffer(file)
  }

  return (
    <div className="settings-section">
      <div className="settings-section-head">
        <div>
          <h2 className="settings-section-title">Importar Dados da Planilha</h2>
          <p className="settings-section-desc">
            Importe lançamentos em lote para a conta de Construção a partir de uma planilha Excel.
          </p>
        </div>
      </div>

      <div className="import-dropzone">
        <div className="import-dropzone-icon">
          <i className="ti ti-file-spreadsheet" aria-hidden="true" />
        </div>
        <p className="import-hint">
          Selecione um arquivo Excel (<strong>.xlsx</strong> ou <strong>.xls</strong>) contendo as colunas <strong>Data</strong>, <strong>Descrição</strong>, <strong>Qtd.</strong>, <strong>Valor Unit.</strong> e <strong>Valor Total</strong>.
        </p>
        <input
          type="file"
          accept=".xlsx, .xls"
          onChange={handleImport}
          ref={fileInputRef}
          style={{ display: 'none' }}
        />
        <button
          type="button"
          className="btn-save"
          onClick={() => fileInputRef.current?.click()}
          disabled={importing}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
        >
          <i
            className={importing ? 'ti ti-loader' : 'ti ti-upload'}
            style={importing ? { animation: 'spin 1s linear infinite' } : {}}
            aria-hidden="true"
          />
          {importing ? 'Importando...' : 'Selecionar Planilha Excel'}
        </button>
      </div>

      <div className="cat-form" style={{ marginTop: 12 }}>
        <div className="cat-form-title">
          <i className="ti ti-sparkles" aria-hidden="true" style={{ marginRight: 6, color: 'var(--brand)' }} />
          Leitura de Cupons por Foto (Gemini AI)
        </div>
        <p className="settings-section-desc" style={{ marginTop: 0 }}>
          Para ler cupons fiscais a partir de fotos (inclusive no GitHub Pages), informe sua chave <strong>Gemini API Key</strong>. Ela fica salva apenas neste navegador (ou defina <code>GEMINI_API_KEY</code> no arquivo <code>.env</code>).
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input
            type="password"
            value={geminiKey}
            onChange={e => setGeminiKey(e.target.value)}
            placeholder="AIza..."
            style={{ flex: 1, minWidth: 220 }}
          />
          <button type="button" className="btn-sm primary" onClick={handleSaveGeminiKey}>
            <i className={keySaved ? 'ti ti-check' : 'ti ti-device-floppy'} aria-hidden="true" />
            {keySaved ? 'Chave Salva!' : 'Salvar Chave'}
          </button>
        </div>
      </div>
    </div>
  )
}

export default function SettingsPage({ activeUser, onBack }) {
  const { expenseCategories, incomeCategories } = useCategories()
  const [tab, setTab] = useState('despesa')
  const isAdmin = activeUser?.profile === 'Administrador'

  return (
    <div className="settings-page">
      <div className="settings-page-header">
        <div className="settings-page-title-group">
          <button type="button" className="btn-sm secondary" onClick={onBack}>
            <i className="ti ti-arrow-left" aria-hidden="true" /> Voltar
          </button>
          <div>
            <h1 className="settings-page-title">Configurações</h1>
            <p className="settings-page-subtitle">
              Gerencie categorias, usuários e importação de dados do sistema.
            </p>
          </div>
        </div>
      </div>

      <div className="settings-page-card">
        <div className="settings-page-tabs" role="tablist" aria-label="Seções de configurações">
          {TABS.map(t => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              className={`settings-page-tab${tab === t.key ? ' active' : ''}`}
              onClick={() => setTab(t.key)}
            >
              <i className={`ti ${t.icon}`} aria-hidden="true" />
              <span className="tab-label-full">{t.label}</span>
              <span className="tab-label-short">{t.shortLabel}</span>
            </button>
          ))}
        </div>

        <div className="settings-page-body" role="tabpanel">
          {tab === 'despesa' && (
            <CategorySection type="despesa" categories={expenseCategories} isAdmin={isAdmin} />
          )}
          {tab === 'receita' && (
            <CategorySection type="receita" categories={incomeCategories} isAdmin={isAdmin} />
          )}
          {tab === 'usuarios' && (
            <UserSection isAdmin={isAdmin} />
          )}
          {tab === 'importar' && (
            <ImportSection />
          )}
        </div>
      </div>
    </div>
  )
}
