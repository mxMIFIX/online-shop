import NotificationBell from './NotificationBell';
import {useState, useEffect, useRef} from 'react';

import {
    ChevronDown,
    LogOut,
    Star,
} from 'lucide-react';

import '../styles/header.css';
import type { AccountDto } from '../../../shared/dto';

export type Page = 'catalog' | 'orders' | 'success';

interface HeaderProps {
    currentPage: Page;
    onPageChange: (page: Page) => void;
    user: AccountDto;
    onLogout: () => void;
    disabled?: boolean;
}

export default function Header({
                                   currentPage,
                                   onPageChange,
                                   user,
                                   onLogout,
                                   disabled = false,
                               }: HeaderProps) {

    const [isOpen, setIsOpen] = useState(false);

    const profileRef = useRef<HTMLDivElement>(null);

    useEffect(() => {

        function handleOutsideClick(event: MouseEvent) {

            if (
                profileRef.current &&
                !profileRef.current.contains(event.target as Node)
            ) {
                setIsOpen(false);
            }
        }

        function handleEscape(event: KeyboardEvent) {

            if (event.key === 'Escape') {
                setIsOpen(false);
            }
        }

        document.addEventListener(
            'mousedown',
            handleOutsideClick,
        );

        document.addEventListener(
            'keydown',
            handleEscape,
        );

        return () => {

            document.removeEventListener(
                'mousedown',
                handleOutsideClick,
            );

            document.removeEventListener(
                'keydown',
                handleEscape,
            );
        };

    }, []);

    return (
        <header className="header">

            <div className="container header-inner">

                <button
                    className="logo"
                    onClick={() => onPageChange('catalog')}
                    aria-label="Головна сторінка StarStore"
                >

                 <span className="logo-icon">

                <Star
                    className="logo-main-star"
                    size={36}
                    fill="currentColor"
                    strokeWidth={2.5}
                    strokeLinejoin="round"
                />

                <Star
                    className="logo-small-star"
                    size={16}
                    fill="currentColor"
                    strokeWidth={2.5}
                    strokeLinejoin="round"
                />

</span>

                    <span className="logo-text">
        star<span>store</span>
    </span>

                </button>

                <nav className="navigation">

                    <button
                        className={
                            currentPage === 'catalog'
                                ? 'nav-link active'
                                : 'nav-link'
                        }
                        onClick={() => onPageChange('catalog')}
                    >
                        Каталог
                    </button>

                    <button
                        className={
                            currentPage === 'orders'
                                ? 'nav-link active'
                                : 'nav-link'
                        }
                        onClick={() => onPageChange('orders')}
                    >
                        Мої замовлення
                    </button>

                </nav>

                <div className="account-actions">
                    <NotificationBell key={user.id} userId={user.id} />
                    <div
                        className="profile"
                        ref={profileRef}
                    >

                        <button
                            className="profile-button"
                            onClick={() => setIsOpen(!isOpen)}
                            disabled={disabled}
                            aria-expanded={isOpen}
                        >

                            <span className="avatar">
                                {user.email.slice(0, 2).toUpperCase()}
                            </span>

                            <span className="profile-name">
                                {user.email.split('@')[0]}
                            </span>

                            <ChevronDown
                                size={18}
                                className={
                                    isOpen
                                        ? 'chevron rotated'
                                        : 'chevron'
                                }
                            />

                        </button>

                        {isOpen && (

                            <div className="profile-dropdown">

                                <div className="profile-email">{user.email}</div>
                                <button className="profile-option" disabled={disabled} onClick={onLogout}>
                                    <LogOut size={18} />
                                    Вийти
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </header>
    );
}
