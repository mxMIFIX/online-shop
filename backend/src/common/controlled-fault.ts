import { unlinkSync, writeSync } from 'node:fs';

export function afterCommitBeforeResponse(): void {
    if (process.env.FAULTS !== 'on') return;

    const place = 'after_commit_before_response';

    try {
        unlinkSync('/faults/' + place);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            return;
        }

        throw error;
    }

    try {
        const event = {
            timestamp: new Date().toISOString(),
            event: 'fault.hit',
            instance: process.env.INSTANCE_ID,
            place,
        };

        writeSync(1, JSON.stringify(event) + '\n');
    } finally {
        process.exit(1);
    }
}