import { Package } from 'lucide-react';
import { model, tint } from '../utils/catalog';

export default function ProductImage({ id }: { id: string }) {
    const { base, shade } = model(id);
    if (base === 203) {
        return <div className="product-image" aria-hidden="true">
            <div className="product-photo" style={{
                backgroundImage: 'url(/images/products/controller.webp)',
                backgroundSize: '700% 100%',
                backgroundPosition: shade / 6 * 100 + '% 0%',
            }} />
        </div>;
    }
    const accessory = base >= 201 && base <= 213;
    if (!accessory && (base < 101 || base > 106)) {
        return <div className="product-image-placeholder"><Package size={40} /></div>;
    }
    const index = base === 213 ? 2 : base - (accessory ? 201 : 101);
    const columns = accessory ? 4 : 3;
    const rows = accessory ? 3 : 2;
    const x = index % columns / (columns - 1) * 100;
    const y = Math.floor(index / columns) / (rows - 1) * 100;
    return <div className="product-image" aria-hidden="true">
        <div className="product-photo" style={{
            backgroundImage: accessory ? 'url(/images/products/accessories.png)' : undefined,
            backgroundPosition: x + '% ' + y + '%',
            backgroundSize: columns * 100 + '% ' + rows * 100 + '%',
            filter: tint(base, shade),
        }} />
    </div>;
}
