import ProductImage from './ProductImage';
import { ShoppingCart } from 'lucide-react';
import type { ProductDto } from '../../../shared/dto';

import '../styles/products.css';

interface ProductCardProps {
    product: ProductDto;
    onAdd: (product: ProductDto) => void;
    disabled: boolean;
}

export default function ProductCard({
                                        product,
                                        onAdd,
                                        disabled,
                                    }: ProductCardProps) {

    const available = product.stock > 0;

    const price = new Intl.NumberFormat('uk-UA', {
        style: 'currency',
        currency: product.currency,
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
    }).format(product.price_minor / 100);

    return (
        <article className="product-card">

            <div className="product-image-wrapper">

                <ProductImage id={product.id} />

            </div>

            <div className="product-info">

                <h3 className="product-title">
                    {product.title}
                </h3>

                <p
                    className={
                        available
                            ? 'product-stock'
                            : 'product-stock unavailable'
                    }
                >

                    {available
                        ? `В наявності · ${product.stock} шт.`
                        : 'Немає в наявності'}

                </p>

                <div className="product-footer">

                    <span className="product-price">
                        {price}
                    </span>

                    <button
                        className="add-to-cart"
                        disabled={!available || disabled}
                        onClick={() => onAdd(product)}
                        aria-label={`Додати ${product.title} до кошика`}
                    >
                        <ShoppingCart
                            size={21}
                            strokeWidth={1.8}
                        />
                    </button>

                </div>

            </div>

        </article>
    );
}