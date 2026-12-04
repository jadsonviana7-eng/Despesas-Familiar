import { useState, useEffect, useRef, useMemo } from 'react'
import { Html5Qrcode } from 'html5-qrcode'
import { useCategories } from '../CategoriesContext'
import {
  consultarNFCe,
  parseNFeXML,
  lerCupomPorFotoIA,
  formatarCNPJ,
  sugerirCategoriaItem,
  normalizarNomeProduto
} from '../utils/nfceUtils'
import './ImportReceiptModal.css'

function comprimirImagemParaBase64(file, maxDim = 1600, quality = 0.86) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Não foi possível ler a imagem selecionada.'))
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => reject(new Error('Formato de imagem inválido ou corrompido.'))
      img.onload = () => {
        let { width, height } = img
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width)
            width = maxDim
          } else {
            width = Math.round((width * maxDim) / height)
            height = maxDim
          }
        }
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, width, height)
        ctx.drawImage(img, 0, 0, width, height)
        const dataUrl = canvas.toDataURL('image/jpeg', quality)
        resolve({
          base64: dataUrl.split(',')[1] || '',
          mimeType: 'image/jpeg',
          previewUrl: dataUrl
        })
      }
      img.src = reader.result
    }
    reader.readAsDataURL(file)
  })
}

function encontrarCategoriaNome(categorias, palavraChave) {
  if (!palavraChave || !Array.isArray(categorias) || categorias.length === 0) return ''
  const alvo = String(palavraChave)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
  const encontrada = categorias.find((c) =>
    String(c.name || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .includes(alvo)
  )
  return encontrada ? encontrada.name : ''
}

function calcularLiquido(qtd, unit, desc) {
  const q = parseFloat(String(qtd).replace(',', '.')) || 0
  const u = parseFloat(String(unit).replace(',', '.')) || 0
  const d = parseFloat(String(desc).replace(',', '.')) || 0
  return Math.max(0, Math.round((q * u - d) * 100) / 100)
}

const fmtBRL = (v) =>
  (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

export default function ImportReceiptModal({
  defaultAccount = 'pessoal',
  onImportBatch,
  onClose
}) {
  const { expenseCategories } = useCategories()

  const [abaAtiva, setAbaAtiva] = useState('camera') // 'camera' | 'foto' | 'link' | 'xml'
  const [urlLink, setUrlLink] = useState('')
  const [carregando, setCarregando] = useState(false)
  const [importando, setImportando] = useState(false)
  const [erro, setErro] = useState('')
  const [notaProcessada, setNotaProcessada] = useState(null)
  const [cameraIniciada, setCameraIniciada] = useState(false)
  const [fotosFila, setFotosFila] = useState([]) // [{ uid, base64, mimeType, previewUrl }]
  const [anexandoParte, setAnexandoParte] = useState(false)
  const appendPhotoInputRef = useRef(null)

  // Revisão do lote
  const [modoImportacao, setModoImportacao] = useState('itens') // 'itens' | 'consolidado'
  const [storeName, setStoreName] = useState('')
  const [dataLote, setDataLote] = useState(() => new Date().toISOString().split('T')[0])
  const [contaLote, setContaLote] = useState(defaultAccount)
  const [categoriaPadrao, setCategoriaPadrao] = useState('')
  const [statusLote, setStatusLote] = useState('pago')
  const [itensRevisao, setItensRevisao] = useState([])

  const html5QrCodeRef = useRef(null)
  const isStartingRef = useRef(false)
  const isStoppingRef = useRef(false)

  useEffect(() => {
    if (!notaProcessada) {
      setItensRevisao([])
      return
    }

    setStoreName(notaProcessada.fornecedor?.nomeExibicao || notaProcessada.fornecedor?.razaoSocial || 'Estabelecimento')
    if (notaProcessada.data) setDataLote(notaProcessada.data)

    const catGeral = encontrarCategoriaNome(expenseCategories, notaProcessada.categoriaSugerida) || ''
    setCategoriaPadrao(catGeral)

    if (notaProcessada.itens?.length > 0) {
      setModoImportacao('itens')
      setItensRevisao(
        notaProcessada.itens.map((item, idx) => {
          const catItem = encontrarCategoriaNome(
            expenseCategories,
            item.categoriaSugerida || sugerirCategoriaItem(item.descricao)
          )
          return {
            uid: `${Date.now()}-${idx}`,
            selecionado: true,
            descricao: item.descricao || `Item ${idx + 1}`,
            quantidade: String(item.quantidade ?? 1),
            unidade: item.unidade || 'UN',
            valorUnitario: String(item.valorUnitario ?? 0),
            desconto: String(item.desconto ?? 0),
            valorTotal: item.valorTotal != null
              ? Number(item.valorTotal)
              : calcularLiquido(item.quantidade ?? 1, item.valorUnitario ?? 0, item.desconto ?? 0),
            categoria: catItem || catGeral || 'Outros'
          }
        })
      )
    } else {
      setModoImportacao('consolidado')
      setItensRevisao([])
    }
  }, [notaProcessada, expenseCategories])

  const pararScanner = async () => {
    if (isStoppingRef.current) return
    isStoppingRef.current = true
    try {
      if (html5QrCodeRef.current && html5QrCodeRef.current.isScanning) {
        await html5QrCodeRef.current.stop()
      }
    } catch {
      // ignora transição concorrente
    } finally {
      isStoppingRef.current = false
      setCameraIniciada(false)
    }
  }

  const iniciarScanner = async () => {
    if (isStartingRef.current || isStoppingRef.current) return
    isStartingRef.current = true
    setErro('')
    try {
      const container = document.getElementById('finance-qr-reader')
      if (!container) return

      if (!html5QrCodeRef.current) {
        html5QrCodeRef.current = new Html5Qrcode('finance-qr-reader')
      }

      await html5QrCodeRef.current.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 240, height: 240 } },
        async (decodedText) => {
          await pararScanner()
          await processarConsulta(decodedText)
        }
      )
      setCameraIniciada(true)
    } catch (err) {
      console.warn('Erro ao iniciar câmera:', err)
      if (!String(err).includes('transition')) {
        setErro('Não foi possível acessar a câmera. Verifique as permissões do navegador ou use "Foto do Cupom (IA)" ou "Link / Chave".')
      }
    } finally {
      isStartingRef.current = false
    }
  }

  useEffect(() => {
    if (abaAtiva === 'camera' && !notaProcessada) {
      const timer = setTimeout(() => iniciarScanner(), 220)
      return () => {
        clearTimeout(timer)
        pararScanner()
      }
    } else {
      pararScanner()
    }
  }, [abaAtiva, notaProcessada])

  useEffect(() => {
    return () => {
      pararScanner()
    }
  }, [])

  async function processarConsulta(urlOuChave) {
    if (!urlOuChave || !urlOuChave.trim()) {
      setErro('Informe o link ou a chave de acesso de 44 dígitos da nota.')
      return
    }
    setCarregando(true)
    setErro('')
    try {
      const dados = await consultarNFCe(urlOuChave)
      setNotaProcessada(dados)
    } catch (err) {
      const msg = err?.message || 'Erro ao consultar nota fiscal na SEFAZ.'
      if (!msg.includes('transition')) setErro(msg)
    } finally {
      setCarregando(false)
    }
  }

  async function handleAdicionarFotos(e) {
    const files = Array.from(e.target.files || [])
    if (files.length === 0) return
    e.target.value = ''

    setErro('')
    try {
      const processadas = await Promise.all(
        files.map(async (file, idx) => {
          const { base64, mimeType, previewUrl } = await comprimirImagemParaBase64(file)
          return {
            uid: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
            base64,
            mimeType,
            previewUrl
          }
        })
      )
      setFotosFila(prev => [...prev, ...processadas])
    } catch (err) {
      setErro(err?.message || 'Erro ao preparar a imagem selecionada.')
    }
  }

  function removerFotoFila(uid) {
    setFotosFila(prev => prev.filter(f => f.uid !== uid))
  }

  function moverFotoFila(idx, dir) {
    setFotosFila(prev => {
      const target = idx + dir
      if (target < 0 || target >= prev.length) return prev
      const next = [...prev]
      const [item] = next.splice(idx, 1)
      next.splice(target, 0, item)
      return next
    })
  }

  async function handleAnalisarFotosFila() {
    if (fotosFila.length === 0) return
    setCarregando(true)
    setErro('')
    try {
      const dados = await lerCupomPorFotoIA(fotosFila)
      setNotaProcessada(dados)
    } catch (err) {
      setErro(err?.message || 'Erro ao analisar as fotos do cupom com IA.')
    } finally {
      setCarregando(false)
    }
  }

  async function handleAnexarMaisFotosNaRevisao(e) {
    const files = Array.from(e.target.files || [])
    if (files.length === 0) return
    e.target.value = ''

    setAnexandoParte(true)
    setErro('')
    try {
      const novasFotos = await Promise.all(files.map(f => comprimirImagemParaBase64(f)))
      const dadosExtras = await lerCupomPorFotoIA(novasFotos)
      const novosItensBrutos = dadosExtras.itens || []

      setItensRevisao(prev => {
        // Evita duplicar itens na borda de sobreposição (compara com os últimos 5 itens existentes)
        const janelaExistente = prev.slice(-5).map(it =>
          `${normalizarNomeProduto(it.descricao)}|${Number(it.valorUnitario).toFixed(2)}|${Number(it.valorTotal).toFixed(2)}`
        )

        const adicionados = []
        novosItensBrutos.forEach((item, idx) => {
          const assinatura = `${normalizarNomeProduto(item.descricao)}|${Number(item.valorUnitario).toFixed(2)}|${Number(item.valorTotal).toFixed(2)}`
          if (idx < 3 && janelaExistente.includes(assinatura)) return

          const catItem = encontrarCategoriaNome(
            expenseCategories,
            item.categoriaSugerida || sugerirCategoriaItem(item.descricao)
          )
          adicionados.push({
            uid: `${Date.now()}-extra-${idx}-${Math.random().toString(36).slice(2, 5)}`,
            selecionado: true,
            descricao: item.descricao || `Item extra ${idx + 1}`,
            quantidade: String(item.quantidade ?? 1),
            unidade: item.unidade || 'UN',
            valorUnitario: String(item.valorUnitario ?? 0),
            desconto: String(item.desconto ?? 0),
            valorTotal: item.valorTotal != null
              ? Number(item.valorTotal)
              : calcularLiquido(item.quantidade ?? 1, item.valorUnitario ?? 0, item.desconto ?? 0),
            categoria: catItem || categoriaPadrao || 'Outros'
          })
        })

        return [...prev, ...adicionados]
      })

      if (dadosExtras.valorTotal > 0 && (!notaProcessada?.valorTotal || dadosExtras.valorTotal > notaProcessada.valorTotal)) {
        setNotaProcessada(prev => prev ? {
          ...prev,
          valorTotal: dadosExtras.valorTotal,
          descontoTotal: dadosExtras.descontoTotal || prev.descontoTotal
        } : prev)
      }
    } catch (err) {
      setErro(err?.message || 'Erro ao ler parte adicional do cupom.')
    } finally {
      setAnexandoParte(false)
    }
  }

  function handleXmlUpload(e) {
    const file = e.target.files?.[0]
    if (!file) return
    e.target.value = ''

    setCarregando(true)
    setErro('')
    const reader = new FileReader()
    reader.onload = (ev) => {
      try {
        const dados = parseNFeXML(ev.target.result)
        setNotaProcessada(dados)
      } catch (err) {
        setErro(err?.message || 'Erro ao processar arquivo XML.')
      } finally {
        setCarregando(false)
      }
    }
    reader.onerror = () => {
      setErro('Erro ao ler o arquivo selecionado.')
      setCarregando(false)
    }
    reader.readAsText(file)
  }

  const mudarAba = async (novaAba) => {
    setErro('')
    if (abaAtiva === 'camera' && novaAba !== 'camera') {
      await pararScanner()
    }
    setAbaAtiva(novaAba)
  }

  const atualizarItem = (uid, campo, valor) => {
    setItensRevisao(prev =>
      prev.map(it => {
        if (it.uid !== uid) return it
        const next = { ...it, [campo]: valor }
        if (campo === 'quantidade' || campo === 'valorUnitario' || campo === 'desconto') {
          next.valorTotal = calcularLiquido(next.quantidade, next.valorUnitario, next.desconto)
        }
        return next
      })
    )
  }

  const adicionarItemManual = () => {
    setModoImportacao('itens')
    setItensRevisao(prev => [
      ...prev,
      {
        uid: `${Date.now()}-${Math.random()}`,
        selecionado: true,
        descricao: '',
        quantidade: '1',
        unidade: 'UN',
        valorUnitario: '0',
        desconto: '0',
        valorTotal: 0,
        categoria: categoriaPadrao || 'Outros'
      }
    ])
  }

  const removerItem = (uid) => {
    setItensRevisao(prev => prev.filter(it => it.uid !== uid))
  }

  const aplicarCategoriaATodos = (novaCat) => {
    setCategoriaPadrao(novaCat)
    if (!novaCat) return
    setItensRevisao(prev => prev.map(it => ({ ...it, categoria: novaCat })))
  }

  const toggleTodos = (marcar) => {
    setItensRevisao(prev => prev.map(it => ({ ...it, selecionado: marcar })))
  }

  const itensSelecionados = useMemo(
    () => itensRevisao.filter(it => it.selecionado && String(it.descricao || '').trim()),
    [itensRevisao]
  )

  const totalSelecionado = useMemo(
    () => Math.round(itensSelecionados.reduce((acc, it) => acc + (Number(it.valorTotal) || 0), 0) * 100) / 100,
    [itensSelecionados]
  )

  const totalDescontoSelecionado = useMemo(
    () => Math.round(itensSelecionados.reduce((acc, it) => acc + (parseFloat(String(it.desconto).replace(',', '.')) || 0), 0) * 100) / 100,
    [itensSelecionados]
  )

  async function handleConfirmar() {
    if (!notaProcessada) return

    if (modoImportacao === 'itens' && itensSelecionados.length === 0) {
      setErro('Selecione ou adicione pelo menos 1 item com descrição para importar.')
      return
    }

    setImportando(true)
    setErro('')
    try {
      const itensFormatados = itensSelecionados.map(it => {
        const qtd = parseFloat(String(it.quantidade).replace(',', '.')) || 1
        const valorUnit = parseFloat(String(it.valorUnitario).replace(',', '.')) || 0
        const desconto = parseFloat(String(it.desconto).replace(',', '.')) || 0
        const valorBruto = Math.round(qtd * valorUnit * 100) / 100
        const valorTotal = Math.round((Number(it.valorTotal) || 0) * 100) / 100
        return {
          descricao: String(it.descricao).trim(),
          quantidade: qtd,
          unidade: it.unidade || 'UN',
          valorUnitario: valorUnit,
          desconto,
          valorBruto,
          valorTotal,
          categoria: it.categoria || categoriaPadrao || 'Outros'
        }
      })

      await onImportBatch({
        modo: modoImportacao,
        account: contaLote,
        data: dataLote || notaProcessada.data || new Date().toISOString().split('T')[0],
        status: statusLote,
        storeName: storeName.trim() || 'Estabelecimento',
        cnpj: notaProcessada.fornecedor?.cnpj || '',
        numeroNota: notaProcessada.numeroNota || '',
        serie: notaProcessada.serie || '',
        chaveAcesso: notaProcessada.chaveAcesso || '',
        origem: notaProcessada.origem || (notaProcessada.viaFotoIA ? 'foto' : 'qr'),
        valorTotalNota: modoImportacao === 'itens'
          ? totalSelecionado
          : (notaProcessada.valorTotal || totalSelecionado),
        descontoTotal: modoImportacao === 'itens'
          ? totalDescontoSelecionado
          : (notaProcessada.descontoTotal || 0),
        categoriaPadrao: categoriaPadrao || 'Outros',
        itens: itensFormatados
      })

      await pararScanner()
      onClose()
    } catch (err) {
      setErro(err?.message || 'Erro ao salvar os itens do cupom no banco de dados.')
    } finally {
      setImportando(false)
    }
  }

  return (
    <div
      className="modal-overlay"
      onClick={async (e) => {
        if (e.target === e.currentTarget) {
          await pararScanner()
          onClose()
        }
      }}
    >
      <div className="modal-box receipt-modal-box" role="dialog" aria-modal="true" aria-label="Importar Cupom Fiscal">
        {/* Header */}
        <div className="modal-header">
          <div className="modal-title">
            <i className="ti ti-qrcode" aria-hidden="true" />
            Importar Cupom Fiscal (NFC-e / Foto IA)
          </div>
          <button
            type="button"
            className="modal-close"
            onClick={async () => {
              await pararScanner()
              onClose()
            }}
            aria-label="Fechar"
          >
            <i className="ti ti-x" aria-hidden="true" />
          </button>
        </div>

        {/* Input Tabs */}
        {!notaProcessada && (
          <div className="receipt-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={abaAtiva === 'camera'}
              className={`receipt-tab${abaAtiva === 'camera' ? ' active' : ''}`}
              onClick={() => mudarAba('camera')}
            >
              <i className="ti ti-qrcode" aria-hidden="true" /> Escanear QR Code
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={abaAtiva === 'foto'}
              className={`receipt-tab${abaAtiva === 'foto' ? ' active' : ''}`}
              onClick={() => mudarAba('foto')}
            >
              <i className="ti ti-sparkles" aria-hidden="true" /> Foto do Cupom (IA)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={abaAtiva === 'link'}
              className={`receipt-tab${abaAtiva === 'link' ? ' active' : ''}`}
              onClick={() => mudarAba('link')}
            >
              <i className="ti ti-link" aria-hidden="true" /> Link / Chave
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={abaAtiva === 'xml'}
              className={`receipt-tab${abaAtiva === 'xml' ? ' active' : ''}`}
              onClick={() => mudarAba('xml')}
            >
              <i className="ti ti-file-code" aria-hidden="true" /> Arquivo XML
            </button>
          </div>
        )}

        {/* Body */}
        <div className="modal-body receipt-modal-body">
          {erro && (
            <div className="receipt-alert error">
              <i className="ti ti-alert-circle" aria-hidden="true" />
              <span>{erro}</span>
            </div>
          )}

          {notaProcessada ? (
            <div className="receipt-review">
              {/* Resumo da Nota */}
              <div className="receipt-summary-banner">
                <div className="receipt-summary-top">
                  <div className="receipt-summary-status">
                    <i className="ti ti-circle-check" aria-hidden="true" />
                    <span>
                      {notaProcessada.modoParcial
                        ? (notaProcessada.emContingencia ? 'Nota em Contingência Identificada' : 'Chave de 44 Dígitos Identificada')
                        : (notaProcessada.viaFotoIA ? 'Cupom Lido com Sucesso via IA!' : 'Cupom Fiscal Identificado!')}
                    </span>
                  </div>
                  <span className="receipt-count-pill">
                    {itensRevisao.length > 0 ? `${itensRevisao.length} itens` : 'Modo Parcial'}
                  </span>
                </div>

                <div className="receipt-summary-grid">
                  <div className="form-group">
                    <label htmlFor="rec-store">Estabelecimento / Loja</label>
                    <input
                      id="rec-store"
                      type="text"
                      value={storeName}
                      onChange={e => setStoreName(e.target.value)}
                      placeholder="Nome do mercado ou loja"
                    />
                    {notaProcessada.fornecedor?.cnpj && (
                      <span className="receipt-cnpj-sub">
                        CNPJ: {formatarCNPJ(notaProcessada.fornecedor.cnpj)}
                        {notaProcessada.numeroNota ? ` • NF ${notaProcessada.numeroNota}` : ''}
                      </span>
                    )}
                  </div>

                  <div className="receipt-summary-total">
                    <span className="receipt-total-label">Valor da Nota</span>
                    <strong className="receipt-total-val">
                      {notaProcessada.valorTotal > 0 ? fmtBRL(notaProcessada.valorTotal) : fmtBRL(totalSelecionado)}
                    </strong>
                    {notaProcessada.descontoTotal > 0 && (
                      <span className="receipt-discount-sub">
                        Descontos: −{fmtBRL(notaProcessada.descontoTotal)}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Modo de Importação */}
              <div className="receipt-mode-switch">
                <button
                  type="button"
                  className={`receipt-mode-btn${modoImportacao === 'itens' ? ' active' : ''}`}
                  onClick={() => setModoImportacao('itens')}
                >
                  <i className="ti ti-list-check" aria-hidden="true" />
                  Item por item ({itensSelecionados.length})
                </button>
                <button
                  type="button"
                  className={`receipt-mode-btn${modoImportacao === 'consolidado' ? ' active' : ''}`}
                  onClick={() => setModoImportacao('consolidado')}
                >
                  <i className="ti ti-stack-2" aria-hidden="true" />
                  Despesa única consolidada
                </button>
              </div>

              {/* Configurações Compartilhadas */}
              <div className="receipt-batch-config">
                <div className="form-group">
                  <label htmlFor="rec-date">Data da Compra</label>
                  <input
                    id="rec-date"
                    type="date"
                    value={dataLote}
                    onChange={e => setDataLote(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="rec-acc">Conta</label>
                  <select id="rec-acc" value={contaLote} onChange={e => setContaLote(e.target.value)}>
                    <option value="pessoal">Finanças Pessoais</option>
                    <option value="construcao">Construção</option>
                  </select>
                </div>
                <div className="form-group">
                  <label htmlFor="rec-cat">Categoria Padrão</label>
                  <select
                    id="rec-cat"
                    value={categoriaPadrao}
                    onChange={e => aplicarCategoriaATodos(e.target.value)}
                  >
                    <option value="">Por item</option>
                    {expenseCategories.map(c => (
                      <option key={c.id} value={c.name}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label htmlFor="rec-status">Status</label>
                  <select id="rec-status" value={statusLote} onChange={e => setStatusLote(e.target.value)}>
                    <option value="pago">Pago</option>
                    <option value="pendente">Pendente</option>
                  </select>
                </div>
              </div>

              {/* Aviso de Nota Parcial */}
              {notaProcessada.modoParcial && itensRevisao.length === 0 && (
                <div className="receipt-alert warning">
                  <i className="ti ti-alert-triangle" aria-hidden="true" />
                  <div>
                    <strong>{notaProcessada.motivoParcial}</strong>
                    <p style={{ marginTop: 4 }}>
                      Use a aba <strong>Foto do Cupom (IA)</strong> para ler todos os itens automaticamente ou clique em <strong>+ Adicionar Item</strong>.
                    </p>
                    <button
                      type="button"
                      className="btn-sm primary"
                      style={{ marginTop: 8 }}
                      onClick={() => {
                        setNotaProcessada(null)
                        mudarAba('foto')
                      }}
                    >
                      <i className="ti ti-sparkles" aria-hidden="true" /> Ler pela Foto do Cupom (IA)
                    </button>
                  </div>
                </div>
              )}

              {/* Lista de Itens (Linha por Linha) */}
              {modoImportacao === 'itens' ? (
                <div className="receipt-items-section">
                  <div className="receipt-items-header">
                    <div className="receipt-items-title-row">
                      <span>Itens do Cupom ({itensSelecionados.length}/{itensRevisao.length})</span>
                      {itensRevisao.length > 0 && (
                        <button
                          type="button"
                          className="receipt-link-btn"
                          onClick={() => toggleTodos(itensSelecionados.length < itensRevisao.length)}
                        >
                          {itensSelecionados.length < itensRevisao.length ? 'Marcar todos' : 'Desmarcar todos'}
                        </button>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <input
                        ref={appendPhotoInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={handleAnexarMaisFotosNaRevisao}
                        style={{ display: 'none' }}
                      />
                      <button
                        type="button"
                        className="btn-sm secondary"
                        disabled={anexandoParte}
                        onClick={() => appendPhotoInputRef.current?.click()}
                      >
                        <i
                          className={anexandoParte ? 'ti ti-loader' : 'ti ti-camera-plus'}
                          style={anexandoParte ? { animation: 'spin 1s linear infinite' } : {}}
                          aria-hidden="true"
                        />
                        {anexandoParte ? 'Lendo parte...' : '+ Mais 1 Foto'}
                      </button>
                      <button type="button" className="btn-sm secondary" onClick={adicionarItemManual}>
                        <i className="ti ti-plus" aria-hidden="true" /> Adicionar Item
                      </button>
                    </div>
                  </div>

                  {itensRevisao.length > 0 && (
                    <div className="receipt-items-list">
                      {itensRevisao.map(item => (
                        <div
                          key={item.uid}
                          className={`receipt-item-card${item.selecionado ? '' : ' unselected'}`}
                        >
                          <div className="receipt-item-top">
                            <input
                              type="checkbox"
                              className="receipt-item-check"
                              checked={item.selecionado}
                              onChange={e => atualizarItem(item.uid, 'selecionado', e.target.checked)}
                              aria-label={`Selecionar ${item.descricao}`}
                            />
                            <input
                              type="text"
                              className="receipt-item-desc"
                              value={item.descricao}
                              onChange={e => atualizarItem(item.uid, 'descricao', e.target.value)}
                              placeholder="Descrição do produto..."
                            />
                            <button
                              type="button"
                              className="act-btn danger"
                              onClick={() => removerItem(item.uid)}
                              title="Remover item"
                            >
                              <i className="ti ti-trash" aria-hidden="true" />
                            </button>
                          </div>

                          <div className="receipt-item-fields">
                            <div className="form-group">
                              <label>Qtd ({item.unidade})</label>
                              <input
                                type="number"
                                step="any"
                                min="0"
                                value={item.quantidade}
                                onChange={e => atualizarItem(item.uid, 'quantidade', e.target.value)}
                              />
                            </div>
                            <div className="form-group">
                              <label>Unit. (R$)</label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={item.valorUnitario}
                                onChange={e => atualizarItem(item.uid, 'valorUnitario', e.target.value)}
                              />
                            </div>
                            <div className="form-group">
                              <label>Desc. (R$)</label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={item.desconto}
                                onChange={e => atualizarItem(item.uid, 'desconto', e.target.value)}
                              />
                            </div>
                            <div className="form-group">
                              <label>Categoria</label>
                              <select
                                value={item.categoria}
                                onChange={e => atualizarItem(item.uid, 'categoria', e.target.value)}
                              >
                                <option value="Outros">Outros</option>
                                {expenseCategories.map(c => (
                                  <option key={c.id} value={c.name}>{c.name}</option>
                                ))}
                              </select>
                            </div>
                            <div className="receipt-item-subtotal">
                              <span>Subtotal</span>
                              <strong>{fmtBRL(item.valorTotal)}</strong>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {itensSelecionados.length > 0 && (
                    <div className="receipt-total-bar">
                      <span>
                        Total líquido ({itensSelecionados.length} {itensSelecionados.length === 1 ? 'item' : 'itens'})
                      </span>
                      <strong>{fmtBRL(totalSelecionado)}</strong>
                    </div>
                  )}
                </div>
              ) : (
                <div className="receipt-consolidated-box">
                  <strong>Lançamento único consolidado</strong>
                  <p>
                    Será criado 1 lançamento de despesa no valor total de{' '}
                    <strong>{fmtBRL(notaProcessada.valorTotal || totalSelecionado)}</strong> para{' '}
                    <strong>{storeName}</strong>, mantendo o cupom e seus itens registrados no histórico de Cupons para consulta e comparação de preços.
                  </p>
                </div>
              )}
            </div>
          ) : (
            <>
              {/* ABA: CÂMERA QR CODE */}
              {abaAtiva === 'camera' && (
                <div className="receipt-qr-stage">
                  <div className="receipt-qr-box">
                    <div id="finance-qr-reader" className="receipt-qr-reader" />
                    {!cameraIniciada && !carregando && (
                      <div className="receipt-qr-placeholder">
                        <i className="ti ti-camera" aria-hidden="true" />
                        <span>Iniciando câmera...</span>
                      </div>
                    )}
                  </div>
                  <p className="receipt-helper-text">
                    Aponte a câmera para o <strong>QR Code</strong> impresso no cupom fiscal (NFC-e).
                  </p>
                </div>
              )}

              {/* ABA: FOTO DO CUPOM (IA) — MÚLTIPLAS PARTES */}
              {abaAtiva === 'foto' && (
                <div className="receipt-photo-stage">
                  <div className="receipt-alert info">
                    <i className="ti ti-sparkles" aria-hidden="true" />
                    <div>
                      <strong>Suporte a cupons longos (1 ou várias fotos em sequência)</strong>
                      <p>
                        Adicione a foto do cupom — se a nota for comprida, tire ou selecione <strong>Parte 1, Parte 2, Parte 3...</strong> A IA une todos os itens na ordem certa e elimina duplicidades nas bordas.
                      </p>
                    </div>
                  </div>

                  {carregando ? (
                    <div className="receipt-loading-box">
                      {fotosFila.length > 0 && (
                        <div className="receipt-thumbs-loading">
                          {fotosFila.map((f, i) => (
                            <img
                              key={f.uid}
                              src={f.previewUrl}
                              alt={`Parte ${i + 1}`}
                              className="receipt-photo-preview"
                            />
                          ))}
                        </div>
                      )}
                      <i className="ti ti-loader loading-spinner" aria-hidden="true" />
                      <strong>
                        Analisando {fotosFila.length} {fotosFila.length === 1 ? 'foto' : 'fotos'} com IA...
                      </strong>
                      <span>Extraindo itens, quantidades, preços unitários e removendo sobreposições</span>
                    </div>
                  ) : (
                    <>
                      <div className="receipt-upload-grid">
                        <label className="receipt-upload-card primary">
                          <span className="receipt-upload-icon">
                            <i className="ti ti-camera" aria-hidden="true" />
                          </span>
                          <strong>{fotosFila.length > 0 ? 'Tirar Próxima Parte' : 'Tirar Foto do Cupom'}</strong>
                          <span>Abre a câmera traseira no celular</span>
                          <input
                            type="file"
                            accept="image/*"
                            capture="environment"
                            onChange={handleAdicionarFotos}
                            style={{ display: 'none' }}
                          />
                        </label>

                        <label className="receipt-upload-card">
                          <span className="receipt-upload-icon secondary">
                            <i className="ti ti-photo-plus" aria-hidden="true" />
                          </span>
                          <strong>{fotosFila.length > 0 ? 'Adicionar da Galeria' : 'Escolher da Galeria'}</strong>
                          <span>Selecione 1 ou várias fotos de uma vez</span>
                          <input
                            type="file"
                            accept="image/*"
                            multiple
                            onChange={handleAdicionarFotos}
                            style={{ display: 'none' }}
                          />
                        </label>
                      </div>

                      {fotosFila.length > 0 && (
                        <div className="receipt-photo-queue">
                          <div className="receipt-photo-queue-head">
                            <span>
                              Fotos selecionadas ({fotosFila.length} {fotosFila.length === 1 ? 'parte' : 'partes'})
                            </span>
                            <button
                              type="button"
                              className="receipt-link-btn"
                              onClick={() => setFotosFila([])}
                            >
                              Limpar tudo
                            </button>
                          </div>

                          <div className="receipt-photo-grid">
                            {fotosFila.map((foto, idx) => (
                              <div key={foto.uid} className="receipt-photo-thumb-card">
                                <span className="receipt-part-badge">Parte {idx + 1}</span>
                                <img src={foto.previewUrl} alt={`Parte ${idx + 1}`} />
                                <div className="receipt-thumb-actions">
                                  <button
                                    type="button"
                                    className="act-btn"
                                    disabled={idx === 0}
                                    onClick={() => moverFotoFila(idx, -1)}
                                    title="Mover para esquerda"
                                  >
                                    <i className="ti ti-chevron-left" aria-hidden="true" />
                                  </button>
                                  <button
                                    type="button"
                                    className="act-btn"
                                    disabled={idx === fotosFila.length - 1}
                                    onClick={() => moverFotoFila(idx, 1)}
                                    title="Mover para direita"
                                  >
                                    <i className="ti ti-chevron-right" aria-hidden="true" />
                                  </button>
                                  <button
                                    type="button"
                                    className="act-btn danger"
                                    onClick={() => removerFotoFila(foto.uid)}
                                    title="Remover foto"
                                  >
                                    <i className="ti ti-trash" aria-hidden="true" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>

                          <button
                            type="button"
                            className="btn-save"
                            onClick={handleAnalisarFotosFila}
                            style={{ width: '100%', display: 'inline-flex', justifyContent: 'center', alignItems: 'center', gap: 8 }}
                          >
                            <i className="ti ti-sparkles" aria-hidden="true" />
                            Analisar {fotosFila.length} {fotosFila.length === 1 ? 'Foto' : 'Fotos'} com IA
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* ABA: LINK / CHAVE */}
              {abaAtiva === 'link' && (
                <div className="receipt-link-stage">
                  <div className="form-group">
                    <label htmlFor="rec-url">Link da SEFAZ ou Chave de Acesso (44 dígitos)</label>
                    <textarea
                      id="rec-url"
                      rows={3}
                      placeholder="Ex: http://nfce.sefaz.pe.gov.br/nfce-web/consultarNFCe?p=2626... ou 44 dígitos da chave"
                      value={urlLink}
                      onChange={e => setUrlLink(e.target.value)}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn-save"
                    disabled={carregando || !urlLink.trim()}
                    onClick={() => processarConsulta(urlLink)}
                    style={{ width: '100%', display: 'inline-flex', justifyContent: 'center', alignItems: 'center', gap: 8 }}
                  >
                    <i className={carregando ? 'ti ti-loader' : 'ti ti-search'} style={carregando ? { animation: 'spin 1s linear infinite' } : {}} aria-hidden="true" />
                    {carregando ? 'Consultando SEFAZ...' : 'Consultar e Ler Cupom'}
                  </button>
                </div>
              )}

              {/* ABA: XML */}
              {abaAtiva === 'xml' && (
                <label className="receipt-upload-card xml-box">
                  <span className="receipt-upload-icon secondary">
                    <i className="ti ti-file-code" aria-hidden="true" />
                  </span>
                  <strong>Selecionar arquivo .XML da NF-e / NFC-e</strong>
                  <span>Extrai todos os itens, quantidades, preços unitários e descontos instantaneamente</span>
                  <input
                    type="file"
                    accept=".xml,text/xml,application/xml"
                    onChange={handleXmlUpload}
                    style={{ display: 'none' }}
                  />
                </label>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        {notaProcessada && (
          <div className="modal-footer receipt-modal-footer">
            <button
              type="button"
              className="btn-cancel"
              disabled={importando}
              onClick={() => {
                setNotaProcessada(null)
                setFotosFila([])
                setErro('')
              }}
            >
              ← Ler Outro Cupom
            </button>
            <button
              type="button"
              className="btn-save"
              disabled={importando || (modoImportacao === 'itens' && itensSelecionados.length === 0)}
              onClick={handleConfirmar}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
            >
              <i
                className={importando ? 'ti ti-loader' : 'ti ti-check'}
                style={importando ? { animation: 'spin 1s linear infinite' } : {}}
                aria-hidden="true"
              />
              {importando
                ? 'Salvando...'
                : modoImportacao === 'itens'
                  ? `Importar ${itensSelecionados.length} ${itensSelecionados.length === 1 ? 'Item' : 'Itens'}`
                  : 'Importar Despesa Única'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
