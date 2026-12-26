import { Plus, ShoppingCart } from 'lucide-react';
import type { ProductDto } from '../../../shared/dto';
import { choices, colorNames, label, model, swatches, tint } from '../utils/catalog';
import { formatPrice } from '../utils/format';
import ProductImage from './ProductImage';
import '../styles/products.css';
import '../styles/variants.css';

interface ProductCardProps {
    product: ProductDto;
    selected?: string;
    quantity: number;
    onSelect: (id: string) => void;
    onAdd: (product: ProductDto) => void;
    disabled: boolean;
}

export default function ProductCard({ product, selected, quantity, onSelect, onAdd, disabled }: ProductCardProps) {
    const { options, availableSizes, shades } = choices(product);
    const item = options.find(o => o.id === selected) ?? options[0];
    const base = model(product.id).base;
    const colors = colorNames(base);
    const dimension = base === 207 ? 'Довжина' : base === 201 ? 'Діагональ' : 'Розмір';
    const stock = item.stock;
    const name = label(item.id, item.title);
    const remaining = Math.min(stock, 100) - quantity;
    return <article className="product-card">
        <div className="product-image-wrapper">
            <ProductImage id={item.id} />
            {quantity > 0 && <span className="sku-caption">У кошику · {quantity}</span>}
        </div>
        <div className="product-info">
            <h3 className="product-title">{product.title}</h3>
            {shades.length > 1 && <div className="sku-colors" role="group" aria-label={'Колір ' + product.title}>
                {shades.map(color => {
                    const option = options.find(o => o.size === item.size && o.color === color);
                    return <button type="button" key={color} title={color} aria-label={color}
                        aria-pressed={item.color === color} disabled={disabled || !option}
                        onClick={() => option && onSelect(option.id)}>
                        <span style={{ background: swatches[colors.indexOf(color)] ?? swatches[0], filter: colors.indexOf(color) > 3 ? tint(base, colors.indexOf(color)) : 'none' }} />
                    </button>;
                })}
                <span>{item.color}</span>
            </div>}
            {availableSizes.length > 1 && <div className="sku-sizes" role="group" aria-label={dimension + ' ' + product.title}>
                {availableSizes.map(size => {
                    const option = options.find(o => o.size === size && o.color === item.color);
                    return <button key={size} type="button" aria-pressed={size === item.size}
                        disabled={disabled || !option} title={dimension + ': ' + size}
                        onClick={() => option && onSelect(option.id)}>{size}</button>;
                })}
            </div>}
            <p className={'product-stock' + (stock ? '' : ' unavailable')} aria-live="polite">
                {!stock ? 'Немає в наявності' : remaining <= 0 ? 'Ліміт у кошику' :
                    (stock <= 5 ? 'Залишилося ' : 'В наявності · ') + stock + ' шт.'}
            </p>
            <div className="product-footer">
                <span className="product-price" aria-live="polite">{formatPrice(item.price_minor)}</span>
                <button type="button" className="add-to-cart" disabled={remaining <= 0 || disabled}
                    onClick={() => onAdd(item)} aria-label={'Додати ' + name + ' до кошика'}>
                    {quantity ? <Plus size={21} /> : <ShoppingCart size={21} strokeWidth={1.8} />}
                </button>
            </div>
        </div>
    </article>;
}
