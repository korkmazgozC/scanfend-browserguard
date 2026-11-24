import { z } from 'zod';

export const DataType = z.enum(['tckn', 'vkn', 'iban', 'card', 'email_bulk', 'phone_bulk']);
export type DataType = z.infer<typeof DataType>;
export const DATA_TYPES = DataType.options;
