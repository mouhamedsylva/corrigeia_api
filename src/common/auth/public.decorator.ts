import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'isPublic';

/** Opens a route to unauthenticated callers (the API is closed by default). */
export const Public = () => SetMetadata(IS_PUBLIC, true);
