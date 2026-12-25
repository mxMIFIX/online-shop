import { useState } from 'react';
import { ShoppingCart } from 'lucide-react';
import type { ProductDto } from '../../../shared/dto';
import ProductImage from './ProductImage';
import '../styles/products.css';
import '../styles/variants.css';

interface ProductCardProps {
    product: ProductDto;
    onAdd: (product: ProductDto) => void;
    disabled: boolean;
}

const prices = new Intl.NumberFormat('uk-UA', {
    style: 'currency',
    currency: 'UAH',
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
});

const shades: Record<string, string> = {
    'Блакитний': '#81bbef',
    'Рожевий': '#ee99bf',
    'М’ятний': '#6ac9ae',
};

export default function ProductCard({ product, onAdd, disabled }: ProductCardProps) {
    const [selected, setSelected] = useState(product.id);
    const variants = product.variants ?? [];
    const variant = variants.find(option => option.id === selected);
    const item = variant ?? product;
    const available = item.stock > 0;

    return (
        <article className="product-card">
            <div className="product-image-wrapper">
                <ProductImage id={item.id} />
                {variants.length > 0 && (
                    <span className="sku-caption" aria-live="polite">
                        {variant ? variant.size + ' · ' + variant.color : 'Стандарт'}
                    </span>
                )}
            </div>
            <div className="product-info">
                <h3 className="product-title">{product.title}</h3>
                {variants.length > 0 && (
                    <div className="sku-options" role="group" aria-label={'Варіант ' + product.title}>
                        <button type="button" disabled={disabled} aria-pressed={!variant}
                            onClick={() => setSelected(product.id)}>
                            <span style={{ background: '#b59bdc' }} />Базовий
                        </button>
                        {variants.map(option => (
                            <button type="button" key={option.id} disabled={disabled}
                                title={option.color + ' · ' + option.stock + ' шт.'}
                                aria-label={option.size + ', ' + option.color}
                                aria-pressed={item.id === option.id}
                                onClick={() => setSelected(option.id)}>
                                <span style={{ background: shades[option.color] ?? '#aaa' }} />
                                {option.size}
                            </button>
                        ))}
                    </div>
                )}
                <p className={available ? 'product-stock' : 'product-stock unavailable'} aria-live="polite">
                    {available ? 'В наявності · ' + item.stock + ' шт.' : 'Немає в наявності'}
                </p>
                <div className="product-footer">
                    <span className="product-price">{prices.format(item.price_minor / 100)}</span>
                    <button type="button" className="add-to-cart" disabled={!available || disabled}
                        onClick={() => onAdd(item)} aria-label={'Додати ' + item.title + ' до кошика'}>
                        <ShoppingCart size={21} strokeWidth={1.8} />
                    </button>
                </div>
            </div>
        </article>
    );
}
