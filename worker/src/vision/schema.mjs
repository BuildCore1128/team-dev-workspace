const string = { type: 'string' };
const candidateProperties = {
  id: string,
  name: string,
  ingredientName: string,
  quantity: { type: ['number', 'null'] },
  unit: { type: ['string', 'null'] },
  confident: { type: 'boolean' },
  note: string,
};

export const VISION_SCHEMA = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['ok', 'no_food'] },
    candidates: {
      type: 'array',
      items: {
        type: 'object',
        properties: candidateProperties,
        required: Object.keys(candidateProperties),
        additionalProperties: false,
      },
    },
    ignored: { type: 'integer' },
  },
  required: ['status', 'candidates', 'ignored'],
  additionalProperties: false,
};
