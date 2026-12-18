import {
    CheckCircle2,
    CircleAlert,
    X,
} from 'lucide-react';

import '../styles/notification.css';

interface NotificationProps {
    type: 'success' | 'error';
    title: string;
    message: string;
    onClose: () => void;
}

export default function Notification({
                                         type,
                                         title,
                                         message,
                                         onClose,
                                     }: NotificationProps) {

    return (
        <div
            className={`notification notification-${type}`}
            role={type === 'error' ? 'alert' : 'status'}
        >

            <div className="notification-icon">

                {type === 'success'
                    ? <CheckCircle2 size={24} />
                    : <CircleAlert size={24} />
                }

            </div>

            <div className="notification-content">

                <h3>{title}</h3>

                <p>{message}</p>

            </div>

            <button
                className="notification-close"
                onClick={onClose}
                aria-label="Закрити повідомлення"
            >
                <X size={18} />
            </button>

        </div>
    );
}