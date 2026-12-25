import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

function derive(password: string, salt: string): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        scrypt(password, salt, 64, {
            N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024,
        }, (error, key) => error ? reject(error) : resolve(key));
    });
}

export async function hashPassword(password: string): Promise<string> {
    const salt = randomBytes(16).toString('hex');
    const key = await derive(password, salt);
    return ['scrypt-v1', salt, key.toString('hex')].join('$');
}

export async function matches(password: string, encoded?: string): Promise<boolean> {
    const [name, salt, expected] = (encoded ?? '').split('$');
    const key = await derive(password, salt || '00000000000000000000000000000000');
    return name === 'scrypt-v1' && /^[a-f0-9]{128}$/.test(expected) &&
        timingSafeEqual(key, Buffer.from(expected, 'hex'));
}
