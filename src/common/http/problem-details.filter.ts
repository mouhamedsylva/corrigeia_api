import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';

/** RFC 9457 "problem details" body returned for every error. */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  errors?: string[];
  code?: string;
}

const TITLES: Partial<Record<number, string>> = {
  400: 'Requête invalide',
  401: 'Authentification requise',
  403: 'Accès refusé',
  404: 'Ressource introuvable',
  409: 'Conflit',
  413: 'Fichier trop volumineux',
  422: 'Opération impossible',
  429: 'Trop de requêtes',
  500: 'Erreur interne',
  503: 'Service indisponible',
};

@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();

    const problem = this.toProblem(exception);
    problem.instance = request.originalUrl;

    if (problem.status >= 500) {
      this.logger.error(exception);
    }

    response
      .status(problem.status)
      .type('application/problem+json')
      .json(problem);
  }

  private toProblem(exception: unknown): ProblemDetails {
    if (!(exception instanceof HttpException)) {
      return this.base(HttpStatus.INTERNAL_SERVER_ERROR);
    }

    const status = exception.getStatus();
    const problem = this.base(status);
    const body = exception.getResponse();

    if (typeof body === 'string') {
      problem.detail = body;
    } else if (body && typeof body === 'object') {
      const { message, code } = body as {
        message?: string | string[];
        code?: string;
      };
      if (Array.isArray(message)) {
        problem.detail = 'Les données envoyées ne sont pas valides.';
        problem.errors = message;
      } else if (message) {
        problem.detail = message;
      }
      if (code) problem.code = code;
    }
    return problem;
  }

  private base(status: number): ProblemDetails {
    return {
      type: 'about:blank',
      title: TITLES[status] ?? 'Erreur',
      status,
    };
  }
}
