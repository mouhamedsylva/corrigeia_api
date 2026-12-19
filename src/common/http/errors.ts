import {
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';

/**
 * Domain errors carry a stable machine-readable `code` (for the mobile app)
 * and a French message (for the teacher).
 */
export const notFound = (what: string) =>
  new NotFoundException({ code: 'not_found', message: `${what} introuvable.` });

export const conflict = (code: string, message: string) =>
  new ConflictException({ code, message });

export const unprocessable = (code: string, message: string) =>
  new UnprocessableEntityException({ code, message });

/** A service the API depends on (SMS gateway, AI…) is off or not answering. */
export const unavailable = (code: string, message: string) =>
  new ServiceUnavailableException({ code, message });
