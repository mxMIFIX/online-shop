import { useEffect, useState } from 'react';
import { Clock3, TimerOff } from 'lucide-react';

import '../styles/reservation-timer.css';

interface ReservationTimerProps {
    expiresAt: string;
}

function getRemainingTime(expiresAt: string): number {
    return Math.max(
        0,
        Math.ceil((Date.parse(expiresAt) - Date.now()) / 1000),
    );
}

export default function ReservationTimer({
                                             expiresAt,
                                         }: ReservationTimerProps) {

    const [remaining, setRemaining] = useState(
        () => getRemainingTime(expiresAt),
    );

    useEffect(() => {
        const timer = window.setInterval(() => {
            const seconds = getRemainingTime(expiresAt);

            setRemaining(seconds);

            if (seconds === 0) {
                window.clearInterval(timer);
            }
        }, 1000);

        return () => window.clearInterval(timer);
    }, [expiresAt]);

    if (remaining === 0) {
        return (
            <span className="reservation-timer timer-expired">
                <TimerOff size={16} />
                Час резерву минув
            </span>
        );
    }

    const minutes = Math.floor(remaining / 60)
        .toString()
        .padStart(2, '0');

    const seconds = (remaining % 60)
        .toString()
        .padStart(2, '0');

    return (
        <span
            className={`reservation-timer ${
                remaining <= 120 ? 'timer-warning' : ''
            }`}
        >
            <Clock3 size={16} />
            {minutes}:{seconds}
        </span>
    );
}