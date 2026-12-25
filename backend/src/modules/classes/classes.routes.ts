import { FastifyInstance } from 'fastify';
import { authMiddleware } from '../../middlewares/auth.middleware';
import { requireRole } from '../../middlewares/role.middleware';
import { ROLE_GROUPS } from '../../config/roles';
import { listerHandler, getHandler, creerHandler, modifierHandler, setProgrammeModeHandler, supprimerHandler, listerElevesHandler, pdfListeClasseHandler, pdfToutesClassesHandler, listerMatieresClasseHandler, ajouterMatiereClasseHandler, modifierMatiereClasseHandler, supprimerMatiereClasseHandler, dupliquerHandler, upsertOverridePeriodeHandler, supprimerOverridePeriodeHandler, reconduireHandler } from './classes.controller';

const lecture        = requireRole(...ROLE_GROUPS.ACADEMIQUE);
const gestion        = requireRole(...ROLE_GROUPS.GESTION);
const adminSeulement = requireRole(...ROLE_GROUPS.ADMIN_ONLY);

export async function classeRoutes(fastify: FastifyInstance) {
  // Liste ouverte à tous : l'agent de scolarité et le pointeur choisissent une classe dans les absences,
  // les finances et l'emploi du temps. Un professeur ne voit que les siennes.
  fastify.get('/',                              { preHandler: [authMiddleware, requireRole(...ROLE_GROUPS.TOUS)] }, listerHandler);
  fastify.post('/',                             { preHandler: [authMiddleware, gestion] }, creerHandler);
  fastify.post('/reconduire',                   { preHandler: [authMiddleware, gestion] }, reconduireHandler);
  fastify.get('/pdf-toutes-classes',            { preHandler: [authMiddleware, lecture] }, pdfToutesClassesHandler);
  fastify.get('/:id',                           { preHandler: [authMiddleware, lecture] }, getHandler);
  fastify.put('/:id',                           { preHandler: [authMiddleware, gestion] }, modifierHandler);
  fastify.put('/:id/programme-mode',            { preHandler: [authMiddleware, gestion] }, setProgrammeModeHandler);
  fastify.delete('/:id',                        { preHandler: [authMiddleware, adminSeulement] }, supprimerHandler);
  fastify.get('/:id/eleves',                    { preHandler: [authMiddleware, lecture] }, listerElevesHandler);
  fastify.post('/:id/dupliquer',                { preHandler: [authMiddleware, gestion] }, dupliquerHandler);
  fastify.get('/:id/pdf-liste',                 { preHandler: [authMiddleware, lecture] }, pdfListeClasseHandler);
  // Programme de matières
  fastify.get('/:id/matieres',                  { preHandler: [authMiddleware, lecture] }, listerMatieresClasseHandler);
  fastify.post('/:id/matieres',                 { preHandler: [authMiddleware, gestion] }, ajouterMatiereClasseHandler);
  fastify.put('/:id/matieres/:matiere_id',      { preHandler: [authMiddleware, gestion] }, modifierMatiereClasseHandler);
  fastify.delete('/:id/matieres/:matiere_id',   { preHandler: [authMiddleware, gestion] }, supprimerMatiereClasseHandler);
  // Overrides par période (coeff/note_max/evaluee)
  fastify.put('/:id/matieres/:matiere_id/periode',                  { preHandler: [authMiddleware, gestion] }, upsertOverridePeriodeHandler);
  fastify.delete('/:id/matieres/:matiere_id/periode/:periode',      { preHandler: [authMiddleware, gestion] }, supprimerOverridePeriodeHandler);
}
