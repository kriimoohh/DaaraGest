import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useApi } from '../../hooks/useApi';
import { toast } from '../../store/toastStore';
import { Badge } from '../../components/ui/Badge';
import { SearchInput } from '../../components/ui/SearchInput';

type Raison = 'aucun_parent' | 'numero_absent' | 'numero_illisible';

interface EleveInjoignable {
  eleve_id: string;
  matricule: string;
  nom_fr: string;
  prenom_fr: string;
  classes: string[];
  raison: Raison;
  parents: { nom_fr: string; lien: string; telephone: string }[];
}

interface Reponse { total_inscrits: number; eleves: EleveInjoignable[] }

const VARIANT: Record<Raison, 'danger' | 'warning'> = {
  aucun_parent: 'danger', numero_absent: 'danger', numero_illisible: 'warning',
};

// Élèves inscrits dont aucun parent n'a de numéro lisible : leur famille ne pourra ni se connecter à
// l'espace famille ni recevoir de message WhatsApp tant que la fiche n'est pas complétée.
export function FamillesInjoignables({ onTotal }: { onTotal?: (n: number) => void }) {
  const { t } = useTranslation();
  const api = useApi();
  const [donnees, setDonnees] = useState<Reponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [recherche, setRecherche] = useState('');

  useEffect(() => {
    setLoading(true);
    api.get<Reponse>('/api/v1/acces-familles/eleves-injoignables')
      .then(r => { setDonnees(r); onTotal?.(r.eleves.length); })
      .catch(() => toast.error(t('common.erreur', 'Erreur de chargement')))
      .finally(() => setLoading(false));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const q = recherche.trim().toLowerCase();
  const lignes = (donnees?.eleves ?? []).filter(e =>
    !q || `${e.prenom_fr} ${e.nom_fr} ${e.matricule} ${e.classes.join(' ')}`.toLowerCase().includes(q));

  return (
    <>
      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <p style={{ fontSize: 13, color: 'var(--ink-2)', margin: 0 }}>
          {donnees
            ? t('acces_familles.resume', {
                defaultValue: '{{n}} élève(s) sur {{total}} inscrits n’ont aucun numéro de parent utilisable. Complétez leur fiche pour que la famille puisse se connecter et recevoir les messages WhatsApp.',
                n: donnees.eleves.length, total: donnees.total_inscrits,
              })
            : t('common.chargement', 'Chargement…')}
        </p>
        <div style={{ marginTop: 12, maxWidth: 360 }}>
          <SearchInput value={recherche} onChange={setRecherche} placeholder={t('gestion_portail.rechercher', 'Rechercher un élève…')} />
        </div>
      </div>

      <div className="card" style={{ overflow: 'hidden' }}>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>{t('gestion_portail.eleve', 'Élève')}</th>
                <th>{t('acces_familles.classe', 'Classe')}</th>
                <th>{t('acces_familles.probleme', 'Problème')}</th>
                <th>{t('acces_familles.parents', 'Parents enregistrés')}</th>
                <th style={{ textAlign: 'end' }}>{t('gestion_portail.actions', 'Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={5} className="empty">{t('common.chargement', 'Chargement…')}</td></tr>
              ) : lignes.length === 0 ? (
                <tr><td colSpan={5} className="empty">{t('acces_familles.aucun', 'Toutes les familles sont joignables')}</td></tr>
              ) : lignes.map(e => (
                <tr key={e.eleve_id}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{e.prenom_fr} {e.nom_fr}</div>
                    <div style={{ fontSize: 11, color: 'var(--ink-4)', fontFamily: 'var(--font-mono)' }}>{e.matricule}</div>
                  </td>
                  <td style={{ fontSize: 13 }}>{e.classes.join(' · ') || '—'}</td>
                  <td><Badge label={t(`acces_familles.raisons.${e.raison}`, e.raison)} variant={VARIANT[e.raison]} /></td>
                  <td style={{ fontSize: 12, color: 'var(--ink-3)' }}>
                    {e.parents.length === 0 ? '—' : e.parents.map((p, i) => (
                      <div key={i}>{p.nom_fr} : <span style={{ fontFamily: 'var(--font-mono)' }} dir="ltr">{p.telephone || '—'}</span></div>
                    ))}
                  </td>
                  <td style={{ textAlign: 'end' }}>
                    <Link className="btn btn-secondary btn-sm" to={`/eleves?q=${encodeURIComponent(e.matricule)}`}>
                      {t('acces_familles.corriger', 'Corriger la fiche')}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
