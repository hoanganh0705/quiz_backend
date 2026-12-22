export interface CryptoProvider {
  hashSha256(value: string): string;
  hmacSha256(value: string, secret: string): string;
  timingSafeEqualHex(a: string, b: string): boolean;
}

export const CRYPTO_PROVIDER = Symbol('CRYPTO_PROVIDER');
