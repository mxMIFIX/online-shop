import { config } from 'dotenv';
import { resolve } from 'node:path';
import { api } from './api';

config({ quiet: true, path: resolve(__dirname, '../../../.env') });

export async function login(name: 'buyer1' | 'buyer2' | 'manager') {
    const password = process.env[name.toUpperCase() + '_PASSWORD'];
    if (!password) throw new Error('Missing test password for ' + name);
    const response = await api.post('/v1/auth/login')
        .send({ email: name + '@example.com', password })
        .expect(200);
    return 'Bearer ' + response.body.access_token;
}

export async function logout(header?: string) {
    if (header) await api.post('/v1/auth/logout').set('Authorization', header).expect(204);
}
