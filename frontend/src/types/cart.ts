import type { ProductDto } from '../../../shared/dto';

export interface CartItem {
    product: ProductDto;
    qty: number;
}