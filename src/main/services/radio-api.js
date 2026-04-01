import * as http from 'node:http'
import * as https from 'node:https'
import { URL } from 'node:url'
import { buildBaseUrl } from './config-store'

const DEFAULT_TIMEOUT_MS = 3_500

function getErrorMessage(error) {
  if (error instanceof Error) {
    return error.message
  }

  return String(error)
}

function requestJson(urlString, timeoutMs) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlString)
    const client = url.protocol === 'https:' ? https : http
    const request = client.request(
      url,
      {
        headers: {
          accept: 'application/json'
        },
        method: 'GET'
      },
      (response) => {
        let body = ''

        response.setEncoding('utf8')
        response.on('data', (chunk) => {
          body += chunk
        })
        response.on('end', () => {
          resolve({
            body,
            statusCode: response.statusCode ?? 0,
            statusMessage: response.statusMessage ?? ''
          })
        })
      }
    )

    request.setTimeout(timeoutMs, () => {
      request.destroy(new Error('request timed out'))
    })

    request.on('error', reject)
    request.end()
  })
}

class RadioApiClient {
  constructor(getConfig) {
    this.getConfig = getConfig
  }

  getBaseUrl() {
    return buildBaseUrl(this.getConfig())
  }

  async fetchJson(pathname, timeoutMs = DEFAULT_TIMEOUT_MS) {
    const baseUrl = this.getBaseUrl()
    const url = `${baseUrl}${pathname}`
    let response

    try {
      response = await requestJson(url, timeoutMs)
    } catch (error) {
      throw new Error(`Cannot reach radio_api at ${baseUrl}: ${getErrorMessage(error)}`)
    }

    const body = response.body
    let payload = {}

    if (body) {
      try {
        payload = JSON.parse(body)
      } catch {
        if (response.statusCode >= 400) {
          throw new Error(`radio_api ${response.statusCode}: ${body}`)
        }

        throw new Error(`radio_api returned invalid JSON from ${url}`)
      }
    }

    if (response.statusCode >= 400) {
      const detail =
        typeof payload?.error === 'string'
          ? payload.error
          : body || response.statusMessage || `HTTP ${response.statusCode}`
      throw new Error(`radio_api ${response.statusCode}: ${detail}`)
    }

    return payload
  }

  async getHealth() {
    return this.fetchJson('/healthz', 2_500)
  }

  async getStations() {
    const payload = await this.fetchJson('/radio')
    return Array.isArray(payload.stations) ? payload.stations : []
  }
}

export {
  RadioApiClient
}
