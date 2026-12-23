// The MCP server the worker runs: Streamable HTTP on this computer only, with plain JSON answers
// and no sessions, so a worker restart costs an agent nothing.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { ListError } from './list'
import { INSTRUCTIONS, isTool, TOOLS, type ToolName } from './tools'

export const HOST = '127.0.0.1'
/** Also in orca-plugin.json, which cannot read it from here. Below 32768, where Linux starts
 *  handing out ports of its own. */
export const PORT = 28617
/** The plugin's version, as agents see it. A test holds both to the manifest. */
export const VERSION = '0.1.0'

/** The versions with an `initialize` handshake. A client that tries a newer one first gets
 *  "method not found" for its probe and falls back to these. */
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26']
const MAX_BODY = 1024 * 1024

export type RunTool = (name: ToolName, args: Record<string, unknown>) => Promise<string>
type Reply = { result: unknown } | { error: { code: number; message: string } }

const failure = (code: number, message: string): Reply => ({ error: { code, message } })
const said = (text: string, isError = false): Reply => ({ result: { content: [{ type: 'text', text }], ...(isError ? { isError } : {}) } })

async function reply(method: unknown, params: Record<string, unknown>, run: RunTool): Promise<Reply> {
  switch (method) {
    case 'initialize':
      return {
        result: {
          protocolVersion: VERSIONS.find((known) => known === params.protocolVersion) ?? VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo: { name: 'grill-list', title: 'Grill List', version: VERSION },
          instructions: INSTRUCTIONS
        }
      }
    case 'ping':
      return { result: {} }
    case 'tools/list':
      return { result: { tools: TOOLS } }
    case 'tools/call': {
      if (!isTool(params.name)) return failure(-32602, `Unknown tool: ${String(params.name)}`)
      const args = params.arguments ?? {}
      if (typeof args !== 'object' || Array.isArray(args)) return failure(-32602, 'arguments must be an object')
      try {
        return said(await run(params.name, args as Record<string, unknown>))
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        return said(error instanceof ListError ? message : `Grill List could not do that, and changed nothing: ${message}`, true)
      }
    }
    default:
      return failure(-32601, `Method not found: ${String(method)}`)
  }
}

function send(res: ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}): void {
  if (body === undefined) return void res.writeHead(status, headers).end()
  res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body))
}

/** The body, or null when it is larger than any real call. */
async function bodyOf(req: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > MAX_BODY) return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function handle(req: IncomingMessage, res: ServerResponse, run: RunTool): Promise<void> {
  // A web page always sends its Origin, and one that points its own name at 127.0.0.1 sends that
  // name as Host. No agent does either, so pages cannot read or write the list.
  const port = req.socket.localPort
  if (req.headers.origin !== undefined || ![`${HOST}:${port}`, `localhost:${port}`].includes(req.headers.host ?? '')) return send(res, 403)
  if (req.url !== '/mcp') return send(res, 404)
  if (req.method !== 'POST') return send(res, 405, undefined, { allow: 'POST' })
  const body = await bodyOf(req)
  if (body === null) return send(res, 413, undefined, { connection: 'close' })
  let message: unknown
  try {
    message = JSON.parse(body)
  } catch {
    return send(res, 400, { jsonrpc: '2.0', id: null, ...failure(-32700, 'Not JSON') })
  }
  if (typeof message !== 'object' || message === null || Array.isArray(message)) {
    return send(res, 400, { jsonrpc: '2.0', id: null, ...failure(-32600, 'Send one JSON-RPC message') })
  }
  const { id, method, params } = message as Record<string, unknown>
  if (id === undefined || method === undefined) return send(res, 202)
  const given = typeof params === 'object' && params !== null ? (params as Record<string, unknown>) : {}
  send(res, 200, { jsonrpc: '2.0', id, ...(await reply(method, given, run)) })
}

export function mcpServer(run: RunTool): Server {
  return createServer((req, res) => {
    handle(req, res, run).catch(() => {
      if (res.headersSent) res.destroy()
      else send(res, 500)
    })
  })
}
