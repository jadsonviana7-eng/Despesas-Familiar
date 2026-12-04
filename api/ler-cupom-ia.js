export const PROMPT_CUPOM_FISCAL = `Você é um extrator preciso de dados de cupons fiscais brasileiros (NFC-e, DANFE NFC-e, Cupom em Contingência, SAT, NF-e).
Analise a imagem do cupom fiscal enviada e retorne APENAS um objeto JSON válido com a seguinte estrutura exata:

{
  "emitente": "Nome do estabelecimento (ex: ATACADAO S.A.)",
  "cnpj": "14 dígitos do CNPJ apenas números, ou string vazia se ilegível",
  "data": "Data de emissão no formato YYYY-MM-DD (se ilegível, string vazia)",
  "numeroNota": "Número da NFC-e/nota apenas números, ou string vazia",
  "chaveAcesso": "44 dígitos da chave de acesso sem espaços, ou string vazia se ilegível",
  "valorTotal": 0.00,
  "descontoTotal": 0.00,
  "itens": [
    {
      "descricao": "Nome completo do produto INCLUINDO embalagem/peso/volume (ex: MARG. DORIANA 1X 1KG, IOG. NESTLE MGO 1X 1150G, ARROZ MARIANO P. T. 1 10X 1KG)",
      "quantidade": 1,
      "unidade": "UN",
      "valorUnitario": 0.00,
      "desconto": 0.00,
      "valorTotal": 0.00
    }
  ]
}

REGRAS OBRIGATÓRIAS:
1. Extraia TODOS os produtos listados no cupom, na ordem em que aparecem.
2. EMBALAGEM/PESO/VOLUME NA DESCRIÇÃO (OBRIGATÓRIO): SEMPRE mantenha na "descricao" a indicação de peso, volume, gramatura ou embalagem por unidade impressa na linha do produto, com espaço após "." e após "X" (ex: "1X 1KG", "1X 1150G", "1X 200G", "10X 1KG", "1X 900ML", "1X 5L", "1X 42UND", "1X 5X 160G", "1X 12R30M"). Exemplo: se a linha mostra "MARG.DORIANA   1X1KG   1 UND9   16,79", a "descricao" DEVE ser "MARG. DORIANA 1X 1KG", "quantidade": 1, "unidade": "UN".
3. NÃO confunda a embalagem ("1X1KG", "10X1KG", "1X200G", "1X42UND") com a quantidade comprada ("quantidade"). A quantidade comprada é o valor da coluna Qtde (ex: "12" em "1X200G 12 UND9", ou "2" em "10X1KG 2 FD01").
4. Limpe códigos numéricos colados na unidade comercial: "UND9" -> "UN", "PCT9" -> "PCT", "FD01" -> "FD", "GFA9" -> "GF", "KG9" -> "KG".
5. Atenção a linhas de desconto logo abaixo de um produto (ex: "desconto sobre item 6,82" ou "DESC. ITEM -1,60"): NÃO crie um item separado para o desconto! Aplique esse valor no campo "desconto" do item IMEDIATAMENTE ANTERIOR e calcule o "valorTotal" daquele item como o valor líquido (quantidade * valorUnitario - desconto).
6. Se o cupom mostrar o valor bruto na coluna "Vl Total" e um "desconto sobre item" na linha seguinte, o campo "valorTotal" do item no JSON deve ser o valor LÍQUIDO (bruto menos o desconto).
7. Todos os valores numéricos (quantidade, valorUnitario, desconto, valorTotal, descontoTotal) devem ser números JSON com ponto decimal (ex: 16.90, nunca string "16,90").
8. Se a quantidade for decimal (ex: 1,105 KG), preserve o decimal (1.105) e unidade "KG".
9. Ignore linhas de cabeçalho, rodapé, tributos, forma de pagamento, troco e propagandas.
10. Retorne SOMENTE o JSON puro, sem markdown e sem explicações.`

function toNumber(val, fallback = 0) {
  if (typeof val === 'number' && Number.isFinite(val)) return val
  if (typeof val === 'string') {
    const cleaned = val.replace(/[^\d.,-]/g, '').replace(',', '.')
    const n = parseFloat(cleaned)
    if (Number.isFinite(n)) return n
  }
  return fallback
}

export function formatarDescricaoProduto(str) {
  return String(str || '')
    .trim()
    // Espaço após "." em abreviações (sem quebrar decimais como 1.115G ou 1.5L)
    .replace(/([^\d\s])\.([A-Za-zÀ-ÿ0-9])/g, '$1. $2')
    // Espaço após "X" em multiplicadores de embalagem (ex: 1X1KG -> 1X 1KG, 1X5X160G -> 1X 5X 160G)
    .replace(/(\d[xX])(?=\d)/g, '$1 ')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

export function normalizarNotaIA(raw) {
  const itensBrutos = Array.isArray(raw?.itens) ? raw.itens : []
  const itens = itensBrutos
    .map((item, idx) => {
      const descricao = formatarDescricaoProduto(item?.descricao || '')
      if (!descricao) return null

      const quantidade = toNumber(item?.quantidade, 1) || 1
      const desconto = Math.max(0, toNumber(item?.desconto, 0))
      let valorUnitario = Math.max(0, toNumber(item?.valorUnitario, 0))
      let valorTotal = Math.max(0, toNumber(item?.valorTotal, 0))

      const bruto = Math.round(quantidade * valorUnitario * 100) / 100
      const liquidoCalc = Math.max(0, Math.round((bruto - desconto) * 100) / 100)

      if (valorTotal === 0 && bruto > 0) {
        valorTotal = liquidoCalc
      } else if (desconto > 0 && Math.abs(valorTotal - bruto) < 0.02) {
        valorTotal = liquidoCalc
      }

      if (valorUnitario === 0 && valorTotal > 0 && quantidade > 0) {
        valorUnitario = Math.round(((valorTotal + desconto) / quantidade) * 100) / 100
      }

      const rawUnidade = String(item?.unidade || 'UN')
        .trim()
        .toUpperCase()
        .replace(/\d+$/, '')
      const unidadeMap = { UND: 'UN', UNID: 'UN', GFA: 'GF', PÇ: 'PC' }
      const unidadeLimpa = unidadeMap[rawUnidade] || rawUnidade.slice(0, 6) || 'UN'

      return {
        codigo: String(item?.codigo || idx + 1),
        descricao,
        quantidade,
        unidade: unidadeLimpa,
        valorUnitario: Math.round(valorUnitario * 100) / 100,
        desconto: Math.round(desconto * 100) / 100,
        valorTotal: Math.round(valorTotal * 100) / 100
      }
    })
    .filter(Boolean)

  const somaItens = Math.round(itens.reduce((acc, i) => acc + i.valorTotal, 0) * 100) / 100
  const somaDescontos = Math.round(itens.reduce((acc, i) => acc + i.desconto, 0) * 100) / 100

  const valorTotal = toNumber(raw?.valorTotal, 0) || somaItens
  const descontoTotal = toNumber(raw?.descontoTotal, 0) || somaDescontos

  const cnpjLimpo = String(raw?.cnpj || '').replace(/\D/g, '').slice(0, 14)
  const chaveLimpa = String(raw?.chaveAcesso || '').replace(/\D/g, '')
  const chaveAcesso = chaveLimpa.length === 44 ? chaveLimpa : ''

  let data = String(raw?.data || '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) {
    const matchBr = data.match(/(\d{2})\/(\d{2})\/(20\d{2})/)
    data = matchBr ? `${matchBr[3]}-${matchBr[2]}-${matchBr[1]}` : ''
  }

  return {
    emitente: String(raw?.emitente || '').trim() || 'Estabelecimento',
    cnpj: cnpjLimpo,
    data,
    numeroNota: String(raw?.numeroNota || '').replace(/\D/g, ''),
    chaveAcesso,
    valorTotal: Math.round(valorTotal * 100) / 100,
    descontoTotal: Math.round(descontoTotal * 100) / 100,
    itens
  }
}

export function buildPromptCupom(totalFotos = 1) {
  if (totalFotos <= 1) return PROMPT_CUPOM_FISCAL
  return `${PROMPT_CUPOM_FISCAL}

INSTRUÇÕES ADICIONAIS PARA CUPOM LONGO (${totalFotos} FOTOS EM SEQUÊNCIA):
8. Você está recebendo ${totalFotos} fotos em sequência (Parte 1 até Parte ${totalFotos}) de UM MESMO cupom fiscal longo.
9. Extraia os dados do cabeçalho (emitente, CNPJ, data, número da nota) preferencialmente das primeiras partes e o valorTotal/descontoTotal do rodapé das últimas partes.
10. Combine TODOS os produtos de todas as fotos na ordem correta do cupom.
11. ATENÇÃO À SOBREPOSIÇÃO: se os últimos produtos de uma foto aparecerem novamente no topo da foto seguinte, NÃO duplique esses produtos! Cada linha real do cupom deve aparecer apenas UMA vez no array "itens".`
}

async function descobrirModelosGemini(apiKey) {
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
        // Prioriza modelos flash mais recentes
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

export async function lerCupomComGemini({ images, imageBase64, mimeType = 'image/jpeg', apiKey }) {
  if (!apiKey) {
    const err = new Error(
      'Chave GEMINI_API_KEY não configurada. Adicione GEMINI_API_KEY no arquivo .env ou informe sua chave em Configurações > Importar.'
    )
    err.statusCode = 503
    throw err
  }

  const listaImagens = Array.isArray(images) && images.length > 0
    ? images
        .map((img) => ({
          base64: String(img?.base64 || img?.imageBase64 || '').replace(/^data:[^;]+;base64,/, '').trim(),
          mimeType: img?.mimeType || 'image/jpeg'
        }))
        .filter((img) => Boolean(img.base64))
    : (() => {
        const b64 = String(imageBase64 || '').replace(/^data:[^;]+;base64,/, '').trim()
        return b64 ? [{ base64: b64, mimeType: mimeType || 'image/jpeg' }] : []
      })()

  if (listaImagens.length === 0) {
    const err = new Error('Imagem do cupom não informada.')
    err.statusCode = 400
    throw err
  }

  const parts = [{ text: buildPromptCupom(listaImagens.length) }]
  listaImagens.forEach((img, idx) => {
    if (listaImagens.length > 1) {
      parts.push({ text: `--- PARTE ${idx + 1} DE ${listaImagens.length} DO CUPOM ---` })
    }
    parts.push({
      inlineData: {
        mimeType: img.mimeType,
        data: img.base64
      }
    })
  })

  const descobertos = await descobrirModelosGemini(apiKey)
  const fallbackPadrao = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-2.5-flash-lite']
  const modelos = Array.from(new Set([...descobertos, ...fallbackPadrao])).slice(0, 6)

  let ultimoErro = null
  let erroQuota = null

  for (const modelo of modelos) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), listaImagens.length > 1 ? 60000 : 35000)

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        signal: controller.signal,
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
        err.statusCode = response.status === 404 ? 502 : response.status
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

      const texto = payload?.candidates?.[0]?.content?.parts
        ?.map((p) => p.text || '')
        .join('')
        .trim()

      if (!texto) {
        ultimoErro = new Error('A IA não retornou dados legíveis para esta imagem. Tente uma foto mais nítida e bem iluminada.')
        ultimoErro.statusCode = 422
        continue
      }

      const jsonTexto = texto
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/\s*```$/, '')
        .trim()

      const parsed = JSON.parse(jsonTexto)
      const nota = normalizarNotaIA(parsed)

      if (!nota.itens.length) {
        const err = new Error('Não foi possível identificar os itens do cupom nesta foto. Tente enquadrar melhor a lista de produtos.')
        err.statusCode = 422
        throw err
      }

      return { nota, modelo }
    } finally {
      clearTimeout(timeout)
    }
  }

  throw erroQuota || ultimoErro || new Error('Falha ao processar a foto do cupom com IA.')
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')

  if (req.method === 'OPTIONS') {
    return res.status(200).end()
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido.' })
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {})
    const apiKey = process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY || ''
    const resultado = await lerCupomComGemini({
      images: body?.images,
      imageBase64: body?.imageBase64,
      mimeType: body?.mimeType || 'image/jpeg',
      apiKey
    })
    return res.status(200).json(resultado)
  } catch (err) {
    const status = err?.statusCode && err.statusCode >= 400 && err.statusCode < 600 ? err.statusCode : 500
    return res.status(status).json({ error: err?.message || 'Erro ao analisar foto do cupom.' })
  }
}
