import type { components } from './api';

type Schemas = components['schemas'];

export type ProductDto = Schemas['Product'];

export type ProductListDto = Schemas['ProductList'];

export type CreateOrderDto = Schemas['CreateOrder'];

export type CreateOrderItemDto = Schemas['CreateOrderItem'];

export type OrderDto = Schemas['Order'];

export type OrderLineDto = Schemas['OrderLine'];

export type OrderListDto = Schemas['OrderList'];

export type ProblemDetailsDto = Schemas['ProblemDetails'];

export type AccountDto = Schemas['Account'];

export type AuthResultDto = Schemas['AuthResult'];

export type CredentialsDto = Schemas['Credentials'];

export type StaffProductDto = Schemas['StaffProduct'];
