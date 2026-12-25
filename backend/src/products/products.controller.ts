import {
    Controller,
    SetMetadata,
    Get,
    Query,
    Header,
} from '@nestjs/common';

import { ProductsService } from './products.service';

import type { ProductListDto } from '../../../shared/dto';

@Controller('v1/products')
export class ProductsController {

    constructor(
        private readonly productsService: ProductsService,
    ) {}

    @Get()
    @Header('X-Catalog-Version', '2')
    @SetMetadata('publicWeb', true)
    async getProducts(
        @Query('limit') limit?: string,
        @Query('cursor') cursor?: string,
    ): Promise<ProductListDto> {

        return this.productsService.getProducts(
            limit,
            cursor,
        );
    }
}
