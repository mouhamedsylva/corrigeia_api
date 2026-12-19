import { Module } from '@nestjs/common';
import { AppConfig } from '../../config/app-config.service.js';
import { AiProvider, DisabledAiProvider } from './ai-provider.js';
import { AiRunsService } from './ai-runs.service.js';
import { AnthropicProvider } from './anthropic.provider.js';

@Module({
  providers: [
    {
      provide: AiProvider,
      inject: [AppConfig],
      useFactory: (config: AppConfig): AiProvider =>
        config.get('AI_PROVIDER') === 'anthropic'
          ? AnthropicProvider.create(config.get('ANTHROPIC_API_KEY'))
          : new DisabledAiProvider(),
    },
    AiRunsService,
  ],
  exports: [AiProvider, AiRunsService],
})
export class AiModule {}
