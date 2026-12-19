import { Body, Controller, Get, Inject, Module, Patch } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  type AuthUser,
  CurrentUser,
} from '../../common/auth/current-user.decorator.js';
import { notFound } from '../../common/http/errors.js';
import { DATABASE, type Database } from '../../database/database.js';
import { users } from '../../database/schema/index.js';

const updateMeSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
});
type UpdateMeDto = z.infer<typeof updateMeSchema>;

const profile = {
  id: users.id,
  phone: users.phone,
  email: users.email,
  fullName: users.fullName,
  plan: users.plan,
  createdAt: users.createdAt,
};

@ApiTags('Profil')
@Controller('me')
export class MeController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  @Get()
  async get(@CurrentUser() user: AuthUser) {
    const [me] = await this.db
      .select(profile)
      .from(users)
      .where(eq(users.id, user.id));
    if (!me) throw notFound('Compte');
    return me;
  }

  @Patch()
  async update(
    @CurrentUser() user: AuthUser,
    @Body({ schema: updateMeSchema }) dto: UpdateMeDto,
  ) {
    const [me] = await this.db
      .update(users)
      .set({ fullName: dto.fullName })
      .where(eq(users.id, user.id))
      .returning(profile);
    if (!me) throw notFound('Compte');
    return me;
  }
}

@Module({ controllers: [MeController] })
export class UsersModule {}
