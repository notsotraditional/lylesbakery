// The owner-edited JSON files, checked once at start-up so a typo in them fails loudly instead of at the till.
import { z } from 'zod';
import rawSite from '../../../public/data/site.json' with { type: 'json' };
import rawSuburbs from '../../../public/data/suburbs.json' with { type: 'json' };

const flavourName = z.string().min(1).max(40);

const siteSchema = z.looseObject({
  boxes: z.array(z.number().int().positive()).min(1),
  prices: z.record(z.string(), z.number().positive().nullable()),
  maxBoxesPerOrder: z.number().int().min(1).max(50),
  lowStockAt: z.number().int().min(0),
  defaultFlavours: z.record(flavourName, z.number().int().min(0).max(5000)),
  collectionNote: z.string(),
  afterOrderNote: z.string(),
});

export const site = siteSchema.parse(rawSite);
export const suburbs = z.record(z.string(), z.array(z.string().min(1))).parse(rawSuburbs);

// lower-case name -> the name as we spell it
export const SUBURBS = new Map();
for (const list of Object.values(suburbs)) for (const s of list) SUBURBS.set(s.toLowerCase(), s);
