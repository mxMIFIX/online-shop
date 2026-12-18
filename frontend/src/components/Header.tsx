import {useState, useEffect, useRef} from 'react';

import {
    ChevronDown,
    Check,
    Star,
} from 'lucide-react';

import '../styles/header.css';

export const USERS = [
    {
        id: '00000000-0000-4000-8000-000000000001',
        name: 'Покупець 1',
        initials: 'П1',
    },
    {
        id: '00000000-0000-4000-8000-000000000002',
        name: 'Покупець 2',
        initials: 'П2',
    },
];

export type Page = 'catalog' | 'orders' | 'success';

interface HeaderProps {
    currentPage: Page;
    onPageChange: (page: Page) => void;
    userId: string;
    onUserChange: (id: string) => void;
    disabled?: boolean;
}

export default function Header({
                                   currentPage,
                                   onPageChange,
                                   userId,
                                   onUserChange,
                                   disabled = false,
                               }: HeaderProps) {

    const [isOpen, setIsOpen] = useState(false);

    const profileRef = useRef<HTMLDivElement>(null);

    const currentUser =
        USERS.find(user => user.id === userId)
        ?? USERS[0];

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
                    aria-label="StarStore — головна"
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
                            {currentUser.initials}
                        </span>

                        <span className="profile-name">
                            {currentUser.name}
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

                            {USERS.map(user => (

                                <button
                                    key={user.id}
                                    className="profile-option"
                                    disabled={disabled}
                                    onClick={() => {
                                        onUserChange(user.id);
                                        setIsOpen(false);
                                    }}
                                >

                                    <span className="avatar">
                                        {user.initials}
                                    </span>

                                    {user.name}

                                    {user.id === userId && (
                                        <Check
                                            size={18}
                                            color="#6046e8"
                                        />
                                    )}

                                </button>

                            ))}

                        </div>
                    )}

                </div>

            </div>

        </header>
    );
}