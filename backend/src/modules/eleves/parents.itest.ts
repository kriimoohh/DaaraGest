import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import prisma from '../../config/database';
import { creerEleve, modifierEleve, importerEleves } from './eleves.service';
import { eleveSchema } from './eleves.schema';

// Intégration : les parents saisis dans la fiche élève sont bien ENREGISTRÉS (création) et
// MODIFIABLES (modification). Avant correctif, la modification ignorait les parents.

const RUN = randomUUID().slice(0, 8);
const etabId = `par-etab-${RUN}`;
const acteurId = 'par-acteur';
const base = { nom_fr: 'Diop', prenom_fr: 'Awa', date_naissance: '2016-03-02', sexe: 'F' as const };

async function nettoyer() {
  await prisma.parent.deleteMany({ where: { eleve: { etablissement_id: etabId } } });
  await prisma.auditLog.deleteMany({ where: { etablissement_id: etabId } });
  await prisma.eleve.deleteMany({ where: { etablissement_id: etabId } });
  await prisma.etablissement.deleteMany({ where: { id: etabId } });
}

beforeAll(async () => {
  await nettoyer();
  await prisma.etablissement.create({ data: { id: etabId, nom_fr: 'Parents Test', code: `PAR${RUN.slice(0, 3).toUpperCase()}` } });
});

afterAll(async () => {
  await nettoyer();
  await prisma.$disconnect();
});

const parentsDe = (eleve_id: string) =>
  prisma.parent.findMany({ where: { eleve_id }, orderBy: { nom_fr: 'asc' }, select: { nom_fr: true, lien: true, telephone: true, telephone_norm: true } });

describe('Parents de la fiche élève', () => {
  it('création : le parent envoyé par le formulaire est enregistré', async () => {
    const data = eleveSchema.parse({ ...base, matricule: `PAR-${RUN}-1`, parent: { nom_fr: 'Moussa Diop', lien: 'père', telephone: '771234567' } });
    const eleve = await creerEleve(etabId, data, acteurId);
    expect(await parentsDe(eleve.id)).toEqual([{ nom_fr: 'Moussa Diop', lien: 'pere', telephone: '771234567', telephone_norm: '+221771234567' }]);
  });

  it('modification : les parents envoyés remplacent les anciens', async () => {
    const eleve = await creerEleve(etabId, eleveSchema.parse({ ...base, matricule: `PAR-${RUN}-2`, parents: [{ nom_fr: 'Ancien', lien: 'tuteur', telephone: '700000000' }] }), acteurId);
    await modifierEleve(eleve.id, etabId, eleveSchema.parse({
      ...base, matricule: `PAR-${RUN}-2`,
      parents: [{ nom_fr: 'Fatou Sow', lien: 'mère', telephone: '781112233' }, { nom_fr: 'Moussa Sow', lien: 'pere', telephone: '' }],
    }), acteurId);
    expect(await parentsDe(eleve.id)).toEqual([
      { nom_fr: 'Fatou Sow', lien: 'mere', telephone: '781112233', telephone_norm: '+221781112233' },
      { nom_fr: 'Moussa Sow', lien: 'pere', telephone: '', telephone_norm: null },
    ]);
  });

  it('modification sans champ parents : les parents existants sont conservés', async () => {
    const eleve = await creerEleve(etabId, eleveSchema.parse({ ...base, matricule: `PAR-${RUN}-3`, parents: [{ nom_fr: 'Garde', lien: 'tuteur', telephone: '761234567', telephone_norm: '+221761234567' }] }), acteurId);
    await modifierEleve(eleve.id, etabId, eleveSchema.parse({ ...base, matricule: `PAR-${RUN}-3`, prenom_fr: 'Aminata' }), acteurId);
    expect(await parentsDe(eleve.id)).toEqual([{ nom_fr: 'Garde', lien: 'tuteur', telephone: '761234567', telephone_norm: '+221761234567' }]);
    expect((await prisma.eleve.findUnique({ where: { id: eleve.id } }))?.prenom_fr).toBe('Aminata');
  });

  it('modification avec parents: [] : tous les parents sont retirés', async () => {
    const eleve = await creerEleve(etabId, eleveSchema.parse({ ...base, matricule: `PAR-${RUN}-4`, parents: [{ nom_fr: 'À retirer', lien: 'tuteur', telephone: '761234567' }] }), acteurId);
    await modifierEleve(eleve.id, etabId, eleveSchema.parse({ ...base, matricule: `PAR-${RUN}-4`, parents: [] }), acteurId);
    expect(await parentsDe(eleve.id)).toEqual([]);
  });

  it('import CSV : le numéro canonique est calculé', async () => {
    const res = await importerEleves(etabId, [{ nom_fr: 'Import', prenom_fr: 'Csv', sexe: 'M', parent_nom_fr: 'Papa Csv', parent_lien: 'pere', parent_telephone: '00221 77 000 11 22' }], acteurId);
    const eleve = await prisma.eleve.findFirstOrThrow({ where: { etablissement_id: etabId, nom_fr: 'Import' } });
    expect(res).toBeTruthy();
    expect(await parentsDe(eleve.id)).toEqual([{ nom_fr: 'Papa Csv', lien: 'pere', telephone: '00221 77 000 11 22', telephone_norm: '+221770001122' }]);
  });

  it('refuse un numéro illisible, mais accepte de renvoyer celui déjà en base', async () => {
    const fiche = (telephone: string) => eleveSchema.parse({ ...base, matricule: `PAR-${RUN}-5`, parents: [{ nom_fr: 'Import', lien: 'pere', telephone }] });
    await expect(creerEleve(etabId, fiche('12345'), acteurId)).rejects.toThrow('invalide');
    const eleve = await creerEleve(etabId, fiche(''), acteurId);
    await prisma.parent.updateMany({ where: { eleve_id: eleve.id }, data: { telephone: '770000' } });
    await modifierEleve(eleve.id, etabId, fiche('770000'), acteurId);
    await expect(modifierEleve(eleve.id, etabId, fiche('77000'), acteurId)).rejects.toThrow('invalide');
  });
});
