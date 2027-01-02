/* -----------------------------------------------------------------------------------
Copyright (c) 2025 Comunidad de Madrid & Alastria
Licensed under the Apache License, Version 2.0 (the "License");
You may not use this file except in compliance with the License.
You may obtain a copy of the License at
http://www.apache.org/licenses/LICENSE-2.0
Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
----------------------------------------------------------------------------------- */
import type { Interface } from 'ethers'

export class RegistryOperationError extends Error {
    constructor(
        message: string,
        readonly reason: string
    ) {
        super(`${message}\n${reason}`)
        this.name = 'RegistryOperationError'
    }
}

/** Decode common ethers and JSON-RPC error envelopes without inspecting calldata. */
export function describeRegistryError(error: unknown, abi: Interface): string {
    const seen = new Set<unknown>()
    const visit = (value: unknown): string | undefined => {
        if (typeof value === 'string' && /^0x[0-9a-fA-F]{8,}$/.test(value)) {
            try {
                const parsed = abi.parseError(value)
                if (parsed)
                    return `${parsed.name}(${parsed.args
                        .map((arg) =>
                            typeof arg === 'string'
                                ? JSON.stringify(arg)
                                : String(arg)
                        )
                        .join(', ')})`
            } catch {
                /* Unknown or malformed revert payload. */
            }
            return `Undecoded revert data: ${value}`
        }
        if (!value || typeof value !== 'object' || seen.has(value)) return
        seen.add(value)
        const envelope = value as Record<string, unknown>
        for (const key of [
            'data',
            'error',
            'info',
            'cause',
            'originalError',
            'return',
            'result',
        ]) {
            const result = visit(envelope[key])
            if (result) return result
        }
    }
    return (
        visit(error) ??
        `${error instanceof Error ? error.message : String(error)}. No decodable revert data was supplied by the provider.`
    )
}
