import { Package } from 'lucide-react';

interface ProductImageProps {
    id: string;
}

const imagePositions: Record<string, string> = {
    '00000000-0000-4000-8000-000000000101': '0% 0%',
    '00000000-0000-4000-8000-000000000102': '50% 0%',
    '00000000-0000-4000-8000-000000000103': '100% 0%',
    '00000000-0000-4000-8000-000000000104': '0% 100%',
    '00000000-0000-4000-8000-000000000105': '50% 100%',
    '00000000-0000-4000-8000-000000000106': '100% 100%',
};

export default function ProductImage({
                                         id,
                                     }: ProductImageProps) {

    const position = imagePositions[id];

    if (!position) {

        return (
            <div className="product-image-placeholder">
                <Package size={40} />
            </div>
        );
    }

    return (
        <div
            className="product-image"
            style={{
                backgroundPosition: position,
            }}
            aria-hidden="true"
        />
    );
}