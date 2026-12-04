// Utilitários para leitura e importação de Cupons Fiscais (NFC-e / NF-e / Foto IA / XML)
import { buildPromptCupom, normalizarNotaIA, formatarDescricaoProduto } from '../../api/ler-cupom-ia.js'

export { formatarDescricaoProduto }

const UF_IBGE = {
  '11': 'RO', '12': 'AC', '13': 'AM', '14': 'RR', '15': 'PA', '16': 'AP', '17': 'TO',
  '21': 'MA', '22': 'PI', '23': 'CE', '24': 'RN', '25': 'PB', '26': 'PE', '27': 'AL',
  '28': 'SE', '29': 'BA', '31': 'MG', '32': 'ES', '33': 'RJ', '35': 'SP', '41': 'PR',
  '42': 'SC', '43': 'RS', '50': 'MS', '51': 'MT', '52': 'GO', '53': 'DF'
}

const UNIDADES_INTEIRAS = new Set([
  'UN', 'UND', 'UNID', 'PC', 'PÇ', 'PCT', 'PAC', 'PACOTE',
  'CX', 'CAIXA', 'FD', 'FARDO', 'PT', 'POTE', 'GF', 'GARRAFA',
  'DZ', 'SC', 'SACO', 'BD', 'BANDEJA', 'FR', 'FRASCO', 'TB', 'TUBO',
  'EMB', 'KIT', 'PAR', 'RL', 'ROLO', 'LA', 'LATA', 'DP', 'DISPLAY', 'SH', 'SACHE'
])

export function isUnidadeInteira(unidade) {
  const u = String(unidade || 'UN')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
  return UNIDADES_INTEIRAS.has(u)
}

export function normalizarQuantidade(qtd, unidade = 'UN', valorUnitario = 0, valorBruto = 0) {
  let q = Number(qtd)
  if (!Number.isFinite(q) || q <= 0) q = 1

  if (isUnidadeInteira(unidade)) {
    const vUnit = Number(valorUnitario) || 0
    const vBruto = Number(valorBruto) || 0
    if (vUnit > 0 && vBruto > 0) {
      const calc = vBruto / vUnit
      const arred = Math.round(calc)
      // Se q*vUnit não bate com vBruto (ex: bug antigo 0.1 * 4.99 != 4.99), usa o inteiro exato
      if (Math.abs(q * vUnit - vBruto) > 0.05 && arred >= 1 && Math.abs(calc - arred) < 0.08) {
        return arred
      }
    }
    return Math.max(1, Math.round(q))
  }

  return Math.round(q * 1000) / 1000
}

function parseNumeroBR(str) {
  if (typeof str === 'number') return isNaN(str) ? 0 : str
  if (!str) return 0
  // Extrai apenas o número válido (evita capturar o ponto de rótulos como "Qtde.:1" -> ".1")
  const match = String(str).match(/-?\d+(?:[.,]\d+)*/)
  if (!match) return 0
  let limpo = match[0]
  if (limpo.includes(',') && limpo.includes('.')) {
    if (limpo.lastIndexOf(',') > limpo.lastIndexOf('.')) {
      limpo = limpo.replace(/\./g, '').replace(',', '.')
    } else {
      limpo = limpo.replace(/,/g, '')
    }
  } else if (limpo.includes(',')) {
    limpo = limpo.replace(',', '.')
  }
  const num = parseFloat(limpo)
  return isNaN(num) ? 0 : num
}

export function sugerirCategoriaItem(descricao) {
  const txt = String(descricao || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

  if (
    txt.includes('arroz') || txt.includes('feijao') || txt.includes('acucar') ||
    txt.includes('cafe') || txt.includes('leite') || txt.includes('pao') ||
    txt.includes('carne') || txt.includes('frango') || txt.includes('ovo') ||
    txt.includes('queijo') || txt.includes('manteiga') || txt.includes('oleo') ||
    txt.includes('macarrao') || txt.includes('biscoito') || txt.includes('suco') ||
    txt.includes('refri') || txt.includes('agua mineral') || txt.includes('banana') ||
    txt.includes('tomate') || txt.includes('cebola') || txt.includes('batata') ||
    txt.includes('iogurte') || txt.includes('farinha') || txt.includes('sal ')
  ) {
    return 'alimentacao'
  }

  if (
    txt.includes('gasolina') || txt.includes('etanol') || txt.includes('diesel') ||
    txt.includes('combust') || txt.includes('uber') || txt.includes('estacion') ||
    txt.includes('pedagio') || txt.includes('pneu') || txt.includes('oleo motor')
  ) {
    return 'transporte'
  }

  if (
    txt.includes('remedio') || txt.includes('medicam') || txt.includes('farmac') ||
    txt.includes('dipirona') || txt.includes('paracetamol') || txt.includes('vitamina') ||
    txt.includes('pomada') || txt.includes('curativo') || txt.includes('alcool 70')
  ) {
    return 'saude'
  }

  if (
    txt.includes('cimento') || txt.includes('areia') || txt.includes('brita') ||
    txt.includes('tijolo') || txt.includes('bloco') || txt.includes('ferro') ||
    txt.includes('vergalhao') || txt.includes('argamassa') || txt.includes('rejunte')
  ) {
    return 'alvenaria'
  }

  if (
    txt.includes('tinta') || txt.includes('piso') || txt.includes('porcelanato') ||
    txt.includes('ceramica') || txt.includes('torneira') || txt.includes('chuveiro') ||
    txt.includes('lampada') || txt.includes('tomada') || txt.includes('fio ') ||
    txt.includes('cabo ') || txt.includes('registro') || txt.includes('porta')
  ) {
    return 'acabamento'
  }

  if (
    txt.includes('deterg') || txt.includes('sabao') || txt.includes('desinf') ||
    txt.includes('agua sanit') || txt.includes('amaciante') || txt.includes('papel higien') ||
    txt.includes('esponja') || txt.includes('saco lixo') || txt.includes('alvejante') ||
    txt.includes('limp')
  ) {
    return 'moradia'
  }

  return null
}

export function normalizarNomeProduto(descricao) {
  return String(descricao || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function extrairChaveAcesso(textoOuUrl) {
  if (!textoOuUrl) return null
  let texto = String(textoOuUrl).trim()

  try {
    texto = decodeURIComponent(texto)
  } catch {
    // mantém original
  }

  const matchParam = texto.match(/[?&](?:p|chNFe|chave)=([0-9]{44})/i)
  if (matchParam && matchParam[1]) return matchParam[1]

  const match44 = texto.match(/(\d{44})/)
  if (match44 && match44[1]) return match44[1]

  const somenteAlfanum = texto.replace(/[\s.\-\r\n]/g, '')
  const match44Limpo = somenteAlfanum.match(/(\d{44})/)
  if (match44Limpo && match44Limpo[1]) return match44Limpo[1]

  return null
}

export function extrairParametrosContingenciaQR(textoOuUrl) {
  if (!textoOuUrl) return { dia: null, valorTotal: 0, emContingencia: false }
  let texto = String(textoOuUrl).trim()
  try {
    texto = decodeURIComponent(texto)
  } catch {
    // ignore
  }

  const matchP = texto.match(/[?&]p=([^&\s]+)/i)
  if (!matchP || !matchP[1]) return { dia: null, valorTotal: 0, emContingencia: false }

  const partes = matchP[1].split('|')
  if (partes.length >= 6 && /^\d{44}$/.test(partes[0])) {
    const diaNum = parseInt(partes[3], 10)
    const dia = !isNaN(diaNum) && diaNum >= 1 && diaNum <= 31 ? String(diaNum).padStart(2, '0') : null
    const rawValor = String(partes[4] || '').trim()
    const valorTotal = /^\d+$/.test(rawValor)
      ? Math.round((Number(rawValor) / 100) * 100) / 100
      : parseNumeroBR(rawValor)
    return { dia, valorTotal, emContingencia: true }
  }

  return { dia: null, valorTotal: 0, emContingencia: false }
}

export function formatarCNPJ(cnpj) {
  const c = String(cnpj || '').replace(/\D/g, '')
  if (c.length !== 14) return cnpj
  return c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')
}

export function extrairDadosChaveAcesso(chaveOuUrl) {
  const chave = extrairChaveAcesso(chaveOuUrl)
  if (!chave || chave.length !== 44) return null

  const contingencia = extrairParametrosContingenciaQR(chaveOuUrl)

  const codUf = chave.slice(0, 2)
  const uf = UF_IBGE[codUf] || 'PE'
  const ano = '20' + chave.slice(2, 4)
  const mes = chave.slice(4, 6)
  const cnpj = chave.slice(6, 20)
  const modelo = chave.slice(20, 22)
  const serie = parseInt(chave.slice(22, 25), 10)
  const numeroNota = parseInt(chave.slice(25, 34), 10)

  const tipoDocumento = modelo === '65' ? 'NFC-e' : modelo === '55' ? 'NF-e' : 'Nota Fiscal'
  const cnpjFmt = formatarCNPJ(cnpj)
  const diaFinal = contingencia.dia || '01'
  const dataEstimada = `${ano}-${mes}-${diaFinal}`

  return {
    chaveAcesso: chave,
    data: dataEstimada,
    numeroNota: String(numeroNota),
    serie: String(serie),
    emContingencia: contingencia.emContingencia,
    fornecedor: {
      razaoSocial: `Fornecedor CNPJ ${cnpjFmt}`,
      nomeFantasia: '',
      cnpj,
      cidade: '',
      uf,
      nomeExibicao: `Fornecedor (${cnpjFmt})`
    },
    descricaoSugerida: `Compra ${tipoDocumento} ${numeroNota} - CNPJ ${cnpjFmt}`,
    valorTotal: contingencia.valorTotal || 0,
    descontoTotal: 0,
    quantidadeItens: 0,
    itens: [],
    categoriaSugerida: null,
    modoParcial: true
  }
}

export function parseNFeXML(xmlString) {
  if (!xmlString) throw new Error('Conteúdo XML vazio.')

  const parser = new DOMParser()
  const xmlDoc = parser.parseFromString(xmlString, 'text/xml')

  const parserError = xmlDoc.querySelector('parsererror')
  if (parserError) throw new Error('Formato XML inválido ou corrompido.')

  const infNFe = xmlDoc.querySelector('infNFe')
  if (!infNFe) throw new Error('Estrutura da Nota Fiscal (infNFe) não encontrada no documento.')

  let chaveAcesso = (infNFe.getAttribute('Id') || '').replace(/^NFe/i, '')
  if (!chaveAcesso) {
    const chNFeTag = xmlDoc.querySelector('chNFe')
    if (chNFeTag) chaveAcesso = chNFeTag.textContent.trim()
  }

  const ide = xmlDoc.querySelector('ide')
  const dhEmi = ide?.querySelector('dhEmi')?.textContent?.trim() || ide?.querySelector('dEmi')?.textContent?.trim() || ''
  const dataFormatada = dhEmi ? dhEmi.split('T')[0] : new Date().toISOString().split('T')[0]
  const nNF = ide?.querySelector('nNF')?.textContent?.trim() || ''
  const serie = ide?.querySelector('serie')?.textContent?.trim() || ''

  const emit = xmlDoc.querySelector('emit')
  const xNome = emit?.querySelector('xNome')?.textContent?.trim() || ''
  const xFant = emit?.querySelector('xFant')?.textContent?.trim() || ''
  const cnpj = emit?.querySelector('CNPJ')?.textContent?.trim() || ''
  const xMun = emit?.querySelector('enderEmit > xMun')?.textContent?.trim() || ''
  const uf = emit?.querySelector('enderEmit > UF')?.textContent?.trim() || ''

  const fornecedorNome = xFant || xNome || 'Estabelecimento'

  const total = xmlDoc.querySelector('total')
  const vNFStr = total?.querySelector('vNF')?.textContent?.trim() ||
                 total?.querySelector('vNFTot')?.textContent?.trim() || '0'
  const vDescTotStr = total?.querySelector('vDesc')?.textContent?.trim() || '0'
  const valorTotal = parseFloat(vNFStr) || 0
  const descontoTotal = parseFloat(vDescTotStr) || 0

  const detElements = xmlDoc.querySelectorAll('det')
  const itens = []
  let totalQuantidadeItens = 0

  detElements.forEach((det, idx) => {
    const prod = det.querySelector('prod')
    if (!prod) return

    const nItem = det.getAttribute('nItem') || String(idx + 1)
    const cProd = prod.querySelector('cProd')?.textContent?.trim() || ''
    const xProd = formatarDescricaoProduto(prod.querySelector('xProd')?.textContent?.trim() || `Item ${nItem}`)
    const rawQtd = parseFloat(prod.querySelector('qCom')?.textContent?.trim() || '1') || 1
    const valorUnitario = parseFloat(prod.querySelector('vUnCom')?.textContent?.trim() || '0') || 0
    const valorBruto = parseFloat(prod.querySelector('vProd')?.textContent?.trim() || '0') || (rawQtd * valorUnitario)
    const desconto = parseFloat(prod.querySelector('vDesc')?.textContent?.trim() || '0') || 0
    const uCom = prod.querySelector('uCom')?.textContent?.trim() || 'UN'
    const quantidade = normalizarQuantidade(rawQtd, uCom, valorUnitario, valorBruto)
    const valorLiquido = Math.max(0, Math.round((valorBruto - desconto) * 100) / 100)

    totalQuantidadeItens += quantidade

    itens.push({
      nItem,
      cProd,
      descricao: xProd,
      quantidade,
      unidade: uCom,
      valorUnitario,
      valorBruto: Math.round(valorBruto * 100) / 100,
      desconto: Math.round(desconto * 100) / 100,
      valorTotal: valorLiquido,
      categoriaSugerida: sugerirCategoriaItem(xProd)
    })
  })

  return {
    chaveAcesso,
    data: dataFormatada,
    numeroNota: nNF,
    serie,
    fornecedor: {
      razaoSocial: xNome || fornecedorNome,
      nomeFantasia: xFant,
      cnpj,
      cidade: xMun,
      uf,
      nomeExibicao: fornecedorNome
    },
    descricaoSugerida: `${fornecedorNome}${nNF ? ` - NF ${nNF}` : ''}`,
    valorTotal: valorTotal || Math.round(itens.reduce((s, i) => s + i.valorTotal, 0) * 100) / 100,
    descontoTotal,
    quantidadeItens: totalQuantidadeItens,
    itens,
    categoriaSugerida: sugerirCategoriaItem(itens.map(i => i.descricao).join(' ')),
    modoParcial: false,
    origem: 'xml'
  }
}

export function parseNFCeHTML(htmlString, urlOuChave = '') {
  if (!htmlString) throw new Error('HTML da SEFAZ vazio.')

  const parser = new DOMParser()
  const doc = parser.parseFromString(htmlString, 'text/html')
  const textoCompleto = doc.body?.textContent || ''

  const chaveAcesso = extrairChaveAcesso(textoCompleto) || extrairChaveAcesso(urlOuChave) || ''

  const xNome =
    doc.querySelector('#u20')?.textContent?.trim() ||
    doc.querySelector('.txtTopo')?.textContent?.trim() ||
    doc.querySelector('#conteudo .txtTopo')?.textContent?.trim() ||
    'Estabelecimento'

  const matchCnpj = textoCompleto.match(/CNPJ\s*:\s*([\d.\-/]{14,18})/i)
  const cnpj = matchCnpj ? matchCnpj[1].replace(/\D/g, '') : (chaveAcesso.length === 44 ? chaveAcesso.slice(6, 20) : '')

  let dataFormatada = new Date().toISOString().split('T')[0]
  const matchData = textoCompleto.match(/Emiss[aã]o\s*:\s*(\d{2})\/(\d{2})\/(\d{4})/i) ||
                    textoCompleto.match(/(\d{2})\/(\d{2})\/(20\d{2})\s+\d{2}:\d{2}/)
  if (matchData) {
    dataFormatada = `${matchData[3]}-${matchData[2]}-${matchData[1]}`
  }

  const matchNum = textoCompleto.match(/N[úu]mero\s*:\s*(\d+)/i)
  const matchSerie = textoCompleto.match(/S[ée]rie\s*:\s*(\d+)/i)
  const nNF = matchNum ? matchNum[1] : (chaveAcesso.length === 44 ? String(parseInt(chaveAcesso.slice(25, 34), 10)) : '')
  const serie = matchSerie ? matchSerie[1] : (chaveAcesso.length === 44 ? String(parseInt(chaveAcesso.slice(22, 25), 10)) : '1')

  const itens = []
  const linhas = doc.querySelectorAll('#tabResult tr, table[id*="tabResult"] tr, tr[id^="Item"]')

  linhas.forEach((tr, idx) => {
    const titEl = tr.querySelector('.txtTit, .txtTit2')
    if (!titEl) return

    const descricao = formatarDescricaoProduto(titEl.textContent.replace(/\s+/g, ' ').trim())
    if (!descricao) return

    const codEl = tr.querySelector('.RCod')
    const cProd = codEl ? codEl.textContent.replace(/[^\dA-Za-z]/g, '').replace(/^C[oó]digo/i, '') : ''

    const qtdEl = tr.querySelector('.Rqtd')
    const unEl = tr.querySelector('.RUN')
    const unitEl = tr.querySelector('.RvlUnit')
    const valEl = tr.querySelector('.valor')

    const rawQtd = qtdEl ? (parseNumeroBR(qtdEl.textContent) || 1) : 1
    const unidade = unEl ? (unEl.textContent.replace(/UN\s*:/i, '').trim() || 'UN') : 'UN'
    const valorUnitario = unitEl ? parseNumeroBR(unitEl.textContent) : 0
    const valorBruto = valEl ? parseNumeroBR(valEl.textContent) : Math.round(rawQtd * valorUnitario * 100) / 100
    const quantidade = normalizarQuantidade(rawQtd, unidade, valorUnitario, valorBruto)

    const textoLinha = tr.textContent || ''
    const matchDescItem = textoLinha.match(/desconto[^0-9]*([\d.,]+)/i)
    const descontoItem = matchDescItem ? parseNumeroBR(matchDescItem[1]) : 0
    const valorLiquido = Math.max(0, Math.round((valorBruto - descontoItem) * 100) / 100)

    itens.push({
      nItem: String(idx + 1),
      cProd,
      descricao,
      quantidade,
      unidade,
      valorUnitario: valorUnitario || (quantidade > 0 ? Math.round((valorBruto / quantidade) * 100) / 100 : 0),
      valorBruto: Math.round(valorBruto * 100) / 100,
      desconto: Math.round(descontoItem * 100) / 100,
      valorTotal: valorLiquido,
      categoriaSugerida: sugerirCategoriaItem(descricao)
    })
  })

  if (itens.length === 0) {
    throw new Error('HTML da SEFAZ não continha tabela de itens (nota pendente de autorização ou protegida por CAPTCHA).')
  }

  let valorPagar = 0
  let descontoTotal = 0

  doc.querySelectorAll('#totalNota > div, #totalNota tr').forEach((row) => {
    const txt = row.textContent || ''
    const numEl = row.querySelector('.totalNumb')
    if (!numEl) return
    const val = parseNumeroBR(numEl.textContent)
    if (/valor\s+a\s+pagar/i.test(txt)) valorPagar = val
    else if (/desconto/i.test(txt)) descontoTotal = val
  })

  if (!valorPagar) {
    const matchValPagar = textoCompleto.match(/Valor\s+a\s+pagar\s*R?\$?\s*:?\s*([\d.,]+)/i)
    if (matchValPagar) valorPagar = parseNumeroBR(matchValPagar[1])
  }
  if (!descontoTotal) {
    const matchDescTot = textoCompleto.match(/Descontos?\s*R?\$?\s*:?\s*([\d.,]+)/i)
    if (matchDescTot) descontoTotal = parseNumeroBR(matchDescTot[1])
  }

  const somaDescontosItens = itens.reduce((acc, it) => acc + it.desconto, 0)
  const somaBrutaItens = itens.reduce((acc, it) => acc + it.valorBruto, 0)
  if (descontoTotal > 0 && somaDescontosItens === 0 && somaBrutaItens > 0) {
    let descontoRestante = Math.round(descontoTotal * 100) / 100
    itens.forEach((it, idx) => {
      const descProporcional = idx === itens.length - 1
        ? descontoRestante
        : Math.round((it.valorBruto / somaBrutaItens) * descontoTotal * 100) / 100
      const descAplicado = Math.min(it.valorBruto, Math.max(0, descProporcional))
      it.desconto = Math.round(descAplicado * 100) / 100
      it.valorTotal = Math.max(0, Math.round((it.valorBruto - it.desconto) * 100) / 100)
      descontoRestante = Math.round((descontoRestante - it.desconto) * 100) / 100
    })
  }

  const somaFinalItens = Math.round(itens.reduce((acc, it) => acc + it.valorTotal, 0) * 100) / 100
  const valorTotal = valorPagar > 0 ? valorPagar : somaFinalItens

  return {
    chaveAcesso,
    data: dataFormatada,
    numeroNota: nNF,
    serie,
    fornecedor: {
      razaoSocial: xNome,
      nomeFantasia: '',
      cnpj,
      cidade: '',
      uf: chaveAcesso.length === 44 ? (UF_IBGE[chaveAcesso.slice(0, 2)] || 'PE') : 'PE',
      nomeExibicao: xNome
    },
    descricaoSugerida: `${xNome}${nNF ? ` - NF ${nNF}` : ''}`,
    valorTotal,
    descontoTotal,
    quantidadeItens: itens.reduce((acc, it) => acc + it.quantidade, 0),
    itens,
    categoriaSugerida: sugerirCategoriaItem(itens.map(i => i.descricao).join(' ')),
    modoParcial: false,
    origem: 'sefaz'
  }
}

export async function consultarNFCe(urlOuChave) {
  if (!urlOuChave) throw new Error('Informe o link ou a chave de acesso da nota.')

  let urlConsulta = String(urlOuChave).trim()
  const chave = extrairChaveAcesso(urlConsulta)

  try {
    urlConsulta = decodeURIComponent(urlConsulta)
  } catch {
    // ignore
  }

  if (!urlConsulta.startsWith('http://') && !urlConsulta.startsWith('https://')) {
    if (chave) {
      urlConsulta = `http://nfce.sefaz.pe.gov.br/nfce-web/consultarNFCe?p=${chave}|2|1`
    } else {
      throw new Error('Chave de acesso de 44 dígitos ou URL da nota fiscal inválida.')
    }
  }

  let motivoParcial = ''

  const tentarParseResposta = (conteudo) => {
    if (!conteudo || typeof conteudo !== 'string') return null
    if (conteudo.includes('<infNFe')) return parseNFeXML(conteudo)
    const matchErroXml = conteudo.match(/<erro>([^<]+)<\/erro>/i)
    if (matchErroXml) {
      motivoParcial = `SEFAZ retornou código de erro ${matchErroXml[1]} (nota em contingência ou pendente de transmissão).`
      return null
    }
    if (conteudo.includes('tabResult') || conteudo.includes('txtTit')) {
      return parseNFCeHTML(conteudo, urlConsulta)
    }
    return null
  }

  // 1. Consulta via proxy same-origin (/api/consultar-nfce — Vite Dev e Vercel)
  try {
    const respApi = await fetch('/api/consultar-nfce', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: urlConsulta, chave })
    })
    const contentType = respApi.headers.get('content-type') || ''
    if (respApi.ok && contentType.includes('application/json')) {
      const jsonApi = await respApi.json().catch(() => null)
      const conteudoApi = jsonApi?.xml || jsonApi?.html || ''
      const resultadoApi = tentarParseResposta(conteudoApi)
      if (resultadoApi) return resultadoApi
      if (!motivoParcial) {
        motivoParcial = jsonApi?.error || 'A SEFAZ não retornou os itens automaticamente (pode exigir CAPTCHA ou estar pendente).'
      }
    } else if (!respApi.ok) {
      motivoParcial = `Proxy /api/consultar-nfce indisponível (HTTP ${respApi.status}).`
    }
  } catch (err) {
    console.warn('Proxy /api/consultar-nfce indisponível:', err)
  }

  // 2. Fallback: extração estruturada dos 44 dígitos + dados de contingência
  if (chave && chave.length === 44) {
    const dadosChave = extrairDadosChaveAcesso(urlConsulta)
    if (dadosChave) {
      return {
        ...dadosChave,
        motivoParcial: motivoParcial || 'A SEFAZ não disponibilizou a lista de produtos automaticamente.'
      }
    }
  }

  throw new Error(
    'Não foi possível consultar a SEFAZ automaticamente. ' +
    'Você pode colar os 44 dígitos da chave, enviar a foto do cupom na aba "Foto do Cupom (IA)" ou fazer upload do arquivo .XML.'
  )
}

function getSavedGeminiKey() {
  try {
    return (
      localStorage.getItem('fin_gemini_api_key') ||
      import.meta.env.VITE_GEMINI_API_KEY ||
      ''
    ).trim()
  } catch {
    return (import.meta.env.VITE_GEMINI_API_KEY || '').trim()
  }
}

async function descobrirModelosNavegador(apiKey) {
  try {
    const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
      headers: { 'x-goog-api-key': apiKey }
    })
    if (!resp.ok) return []
    const data = await resp.json().catch(() => null)
    const models = Array.isArray(data?.models) ? data.models : []
    return models
      .filter((m) =>
        Array.isArray(m.supportedGenerationMethods) &&
        m.supportedGenerationMethods.includes('generateContent') &&
        /gemini/i.test(m.name || '') &&
        !/embedding|tts|imagen|veo|audio|robotics|computer-use/i.test(m.name || '')
      )
      .map((m) => String(m.name).replace(/^models\//, ''))
      .sort((a, b) => {
        const score = (n) => {
          let s = 0
          if (/flash/i.test(n)) s += 100
          if (/3\./i.test(n)) s += 40
          else if (/2\.5/i.test(n)) s += 20
          if (/lite/i.test(n)) s -= 5
          if (/preview|exp/i.test(n)) s -= 2
          return s
        }
        return score(b) - score(a)
      })
  } catch {
    return []
  }
}

async function lerCupomDiretoNoNavegador(listaImagens, apiKey) {
  const descobertos = await descobrirModelosNavegador(apiKey)
  const fallbackPadrao = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-2.5-flash-lite']
  const modelos = Array.from(new Set([...descobertos, ...fallbackPadrao])).slice(0, 6)
  let ultimoErro = null
  let erroQuota = null

  const parts = [{ text: buildPromptCupom(listaImagens.length) }]
  listaImagens.forEach((img, idx) => {
    if (listaImagens.length > 1) {
      parts.push({ text: `--- PARTE ${idx + 1} DE ${listaImagens.length} DO CUPOM ---` })
    }
    parts.push({
      inlineData: { mimeType: img.mimeType || 'image/jpeg', data: img.base64 }
    })
  })

  for (const modelo of modelos) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json'
        }
      })
    })

    const payload = await response.json().catch(() => null)
    if (!response.ok) {
      let msg = payload?.error?.message || `Erro HTTP ${response.status} na API Gemini`
      if (response.status === 403 || /permission denied/i.test(msg)) {
        msg = 'Permissão negada na API Gemini (403). Verifique se a chave informada é uma Gemini API Key válida gerada em aistudio.google.com/apikey (não a chave do Firebase) e se a API Generative Language está ativada.'
      }
      const err = new Error(msg)
      if (response.status === 429) {
        erroQuota = err
        continue
      }
      if (response.status === 404 || response.status === 503 || /no longer available/i.test(msg)) {
        ultimoErro = err
        continue
      }
      throw err
    }

    const texto = payload?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('').trim()
    if (!texto) continue

    const jsonTexto = texto.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/, '').trim()
    const parsed = JSON.parse(jsonTexto)
    const nota = normalizarNotaIA(parsed)
    if (!nota.itens.length) {
      throw new Error('Não foi possível identificar os itens do cupom nesta foto. Tente enquadrar melhor a lista de produtos.')
    }
    return { nota, modelo }
  }

  throw erroQuota || ultimoErro || new Error('Falha ao processar a foto do cupom com IA.')
}

function formatarNotaIA(nota) {
  const emitente = nota.emitente || 'Estabelecimento'
  const cnpj = nota.cnpj || ''
  const numeroNota = nota.numeroNota || ''
  const chaveAcesso = nota.chaveAcesso || ''
  const dataFormatada = nota.data || new Date().toISOString().split('T')[0]

  const itens = nota.itens.map((item, idx) => {
    const unidade = item.unidade || 'UN'
    const valorUnitario = item.valorUnitario || 0
    const valorTotal = item.valorTotal || 0
    const desconto = item.desconto || 0
    const quantidade = normalizarQuantidade(item.quantidade || 1, unidade, valorUnitario, valorTotal + desconto)
    return {
      codigo: item.codigo || String(idx + 1),
      descricao: item.descricao,
      quantidade,
      unidade,
      valorUnitario,
      desconto,
      valorTotal,
      categoriaSugerida: sugerirCategoriaItem(item.descricao)
    }
  })

  const descontoTotal = nota.descontoTotal || itens.reduce((acc, i) => acc + (i.desconto || 0), 0)
  const valorTotal = nota.valorTotal || Math.round(itens.reduce((acc, i) => acc + (i.valorTotal || 0), 0) * 100) / 100

  return {
    chaveAcesso,
    data: dataFormatada,
    numeroNota,
    serie: '',
    fornecedor: {
      razaoSocial: emitente,
      nomeFantasia: emitente,
      cnpj,
      cidade: '',
      uf: '',
      nomeExibicao: emitente
    },
    descricaoSugerida: `${emitente}${numeroNota ? ` - NF ${numeroNota}` : ''}`,
    valorTotal,
    descontoTotal,
    quantidadeItens: itens.reduce((acc, i) => acc + (i.quantidade || 1), 0),
    itens,
    categoriaSugerida: sugerirCategoriaItem(itens.map(i => i.descricao).join(' ')),
    modoParcial: false,
    viaFotoIA: true,
    origem: 'foto'
  }
}

export async function lerCupomPorFotoIA(imagesOrBase64, mimeType = 'image/jpeg') {
  const savedKey = getSavedGeminiKey()
  const listaImagens = Array.isArray(imagesOrBase64)
    ? imagesOrBase64
        .map(img => ({
          base64: String(img?.base64 || '').replace(/^data:[^;]+;base64,/, '').trim(),
          mimeType: img?.mimeType || 'image/jpeg'
        }))
        .filter(img => Boolean(img.base64))
    : [{ base64: String(imagesOrBase64 || '').replace(/^data:[^;]+;base64,/, '').trim(), mimeType }]

  if (listaImagens.length === 0 || !listaImagens[0].base64) {
    throw new Error('Nenhuma imagem válida foi selecionada.')
  }

  // 1. Tenta via rota /api/ler-cupom-ia (Vite Dev / Vercel)
  try {
    const resp = await fetch('/api/ler-cupom-ia', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        images: listaImagens,
        apiKey: savedKey || undefined
      })
    })

    const contentType = resp.headers.get('content-type') || ''
    const data = contentType.includes('application/json') ? await resp.json().catch(() => null) : null

    if (resp.ok && data?.nota) {
      return formatarNotaIA(data.nota)
    }

    if (resp.status !== 404 && !savedKey) {
      throw new Error(data?.error || `Erro ao analisar foto do cupom (HTTP ${resp.status}).`)
    }
  } catch (err) {
    if (!savedKey) {
      throw new Error(
        err?.message ||
        'Não foi possível conectar à leitura por IA. Configure sua GEMINI_API_KEY no arquivo .env ou em Configurações > Importar.'
      )
    }
  }

  // 2. Fallback direto no navegador (funciona em GitHub Pages se o usuário salvou a chave Gemini)
  if (!savedKey) {
    throw new Error('Configure sua chave GEMINI_API_KEY no arquivo .env ou em Configurações > Importar para ler fotos de cupons.')
  }

  const { nota } = await lerCupomDiretoNoNavegador(listaImagens, savedKey)
  return formatarNotaIA(nota)
}
