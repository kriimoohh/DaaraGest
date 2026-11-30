import { useTranslation } from 'react-i18next';
import { Modal } from './Modal';
import { Button } from './Button';
import { useConfirmStore } from '../../store/confirmStore';

// Monté une fois à la racine : affiche les demandes de `confirmer()`.
export function ConfirmHost() {
  const { t } = useTranslation();
  const demande = useConfirmStore(s => s.demande);
  const repondre = useConfirmStore(s => s.repondre);
  return (
    <Modal isOpen={!!demande} onClose={() => repondre(false)} title={demande?.titre ?? t('confirm.titre', 'Confirmer')} size="sm">
      <p style={{ color: 'var(--ink-2)', marginBottom: 24, whiteSpace: 'pre-line' }}>{demande?.message}</p>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12 }}>
        <Button variant="secondary" onClick={() => repondre(false)}>{t('actions.annuler')}</Button>
        <Button variant={demande?.danger ? 'danger' : 'primary'} onClick={() => repondre(true)} autoFocus>
          {demande?.bouton ?? t('confirm.confirmer', 'Confirmer')}
        </Button>
      </div>
    </Modal>
  );
}
