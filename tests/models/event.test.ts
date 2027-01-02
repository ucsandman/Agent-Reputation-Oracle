import { describe, expect, it } from 'vitest';
import { ReputationEventSchema } from '../../src/models/event.js';

const idSchema = ReputationEventSchema.shape.id;

describe('event id', () => {
  it.each([
    ['v4', '3b241101-e2bb-4255-8caf-4136c566a962'],
    ['v5', '74738ff5-5367-5958-9aee-98fffdcd1876'],
    ['no version or variant bits', '11111111-1111-0111-0111-111111111111'],
  ])('accepts a UUID shaped id: %s', (_name, id) => {
    expect(idSchema.safeParse(id).success).toBe(true);
  });

  it.each(['not-a-uuid', '3b241101e2bb42558caf4136c566a962', ''])('rejects %j', (id) => {
    expect(idSchema.safeParse(id).success).toBe(false);
  });
});
