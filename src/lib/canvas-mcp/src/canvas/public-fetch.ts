import { Agent, fetch as undiciFetch } from "undici";
import type { FetchLike } from "./client.ts";
import { publicIpv4Lookup } from "./public-address.ts";

const publicAddressAgent = new Agent({
    connect: { lookup: publicIpv4Lookup, timeout: 15_000 },
    connections: 8,
});

function headerRecord(headers: HeadersInit | undefined): Record<string, string> {
    const result: Record<string, string> = {};
    if (!headers) return result;
    new Headers(headers).forEach((value, key) => {
        result[key] = value;
    });
    return result;
}

export const publicCanvasFetch: FetchLike = (url, init) => {
    const body = typeof init?.body === "string" ? init.body : undefined;
    const signal = init?.signal;
    const redirect = init?.redirect === "manual" || init?.redirect === "error" ? init.redirect : "manual";
    return undiciFetch(url, {
        method: init?.method ?? "GET",
        headers: headerRecord(init?.headers),
        redirect,
        ...(signal !== undefined ? { signal } : {}),
        ...(body !== undefined ? { body } : {}),
        dispatcher: publicAddressAgent,
    });
};
