import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LogoMark } from '../../components/ui/LogoMark';
import { useTheme } from '../../hooks/useTheme';
import { useAuthStore } from '../../store/authStore';
import bulletin from '../../assets/landing/bulletin.webp';
import familleFr from '../../assets/landing/famille-fr.webp';
import familleAr from '../../assets/landing/famille-ar.webp';
import resultatsFr from '../../assets/landing/resultats-fr.webp';
import resultatsAr from '../../assets/landing/resultats-ar.webp';
import financesFr from '../../assets/landing/finances-fr.webp';
import financesAr from '../../assets/landing/finances-ar.webp';
import tableauFr from '../../assets/landing/tableau-fr.webp';
import tableauAr from '../../assets/landing/tableau-ar.webp';
import { CONTACT_DEMO, CONTENU, type Langue } from './contenu';
import './landing.css';

const Marque = () => <>Daara<b>Gest</b></>;

// Page d'accueil publique (/, /guide). Captures : données fictives de la base de démonstration.
export function LandingPage() {
  const { i18n } = useTranslation();
  const [langue, setLangue] = useState<Langue>(() => (i18n.language.startsWith('ar') ? 'ar' : i18n.language.startsWith('en') ? 'en' : 'fr'));
  const { theme, toggleTheme } = useTheme();
  const { isAuthenticated } = useAuthStore();
  const c = CONTENU[langue];
  const ar = langue === 'ar';

  const choisirLangue = (l: Langue) => {
    setLangue(l);
    i18n.changeLanguage(l);
    document.documentElement.dir = l === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = l;
  };

  const acces = isAuthenticated ? { to: '/dashboard', texte: c.tableau } : { to: '/login', texte: c.connexion };
  const principal = CONTACT_DEMO
    ? <a href={CONTACT_DEMO} className="btn btn-primary btn-lg">{c.demo}</a>
    : <Link to={acces.to} className="btn btn-primary btn-lg">{acces.texte}</Link>;
  const vues = [
    <img key="f" className="ld-doc" src={ar ? financesAr : financesFr} width={1280} height={850} alt={c.benefices.rangs[0].alt} loading="lazy" />,
    <img key="r" className="ld-tel" src={ar ? resultatsAr : resultatsFr} width={780} height={1520} alt={c.benefices.rangs[1].alt} loading="lazy" />,
    <img key="t" className="ld-doc" src={ar ? tableauAr : tableauFr} width={1280} height={850} alt={c.benefices.rangs[2].alt} loading="lazy" />,
  ];

  return (
    <div className="ld">
      <header className="ld-nav">
        <div className="ld-in">
          <Link to="/" className="ld-logo"><LogoMark size={30} /><span><Marque /></span></Link>
          <nav className="ld-liens">
            <a href="#avantages">{c.nav.benefices}</a>
            <a href="#etapes">{c.nav.etapes}</a>
            <a href="#questions">{c.nav.faq}</a>
          </nav>
          <select className="input" value={langue} onChange={e => choisirLangue(e.target.value as Langue)} aria-label={c.nav.langue}>
            <option value="fr">FR</option>
            <option value="ar">AR</option>
            <option value="en">EN</option>
          </select>
          <button type="button" className="tb-btn" onClick={toggleTheme} title={c.nav.theme} aria-label={c.nav.theme}>
            <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
              <circle cx="12" cy="12" r="8" /><path d={theme === 'dark' ? 'M12 4a8 8 0 000 16z' : 'M12 4a8 8 0 010 16z'} fill="currentColor" />
            </svg>
          </button>
          <Link to={acces.to} className={`btn btn-sm ${CONTACT_DEMO ? 'btn-secondary' : 'btn-primary'}`}>{acces.texte}</Link>
        </div>
      </header>

      <main>
        <section className="ld-hero">
          <div className="ld-in">
            <div>
              <h1>{c.hero.titre}</h1>
              <p className="ld-chapo">{c.hero.texte}</p>
              <div className="ld-actions">
                {principal}
                <a href="#etapes" className="btn btn-secondary btn-lg">{c.decouvrir}</a>
              </div>
            </div>
            <div className="ld-scene">
              <img className="ld-doc" src={bulletin} width={1140} height={1192} alt={c.hero.altBulletin} />
              <img className="ld-tel" src={ar ? familleAr : familleFr} width={780} height={1520} alt={c.hero.altFamille} />
            </div>
          </div>
        </section>

        <section className="ld-sec ld-pb">
          <div className="ld-in">
            <h2>{c.problemes.titre}</h2>
            <p className="ld-chapo">{c.problemes.texte}</p>
            <ul className="ld-registre">
              {c.problemes.lignes.map(l => <li key={l.avant}><p>{l.avant}</p><p>{l.apres}</p></li>)}
            </ul>
          </div>
        </section>

        <section className="ld-sec" id="avantages">
          <div className="ld-in">
            <h2>{c.benefices.titre}</h2>
            {c.benefices.rangs.map((r, i) => (
              <article className="ld-rang" key={r.titre}>
                <div>
                  <h3>{r.titre}</h3>
                  <p>{r.texte}</p>
                  <ul>{r.points.map(p => <li key={p}>{p}</li>)}</ul>
                </div>
                <div className={`ld-vue${i === 1 ? ' ld-vue-tel' : ''}`}>{vues[i]}</div>
              </article>
            ))}
            <div className="ld-aussi">
              <strong>{c.benefices.aussi}</strong>
              <ul>{c.benefices.modules.map(m => <li key={m}>{m}</li>)}</ul>
            </div>
          </div>
        </section>

        <section className="ld-sec ld-etapes" id="etapes">
          <div className="ld-in">
            <h2>{c.etapes.titre}</h2>
            <ol>{c.etapes.liste.map(e => <li key={e.titre}><h3>{e.titre}</h3><p>{e.texte}</p></li>)}</ol>
          </div>
        </section>

        <section className="ld-sec ld-faq" id="questions">
          <div className="ld-in">
            <h2>{c.faq.titre}</h2>
            <div>{c.faq.liste.map(f => <details key={f.q}><summary>{f.q}</summary><p>{f.r}</p></details>)}</div>
          </div>
        </section>

        <section className="ld-sec ld-cta">
          <div className="ld-in">
            <div>
              <div><h2>{c.cta.titre}</h2><p>{c.cta.texte}</p></div>
              {principal}
            </div>
          </div>
        </section>
      </main>

      <footer className="ld-pied">
        <div className="ld-in">
          <Link to="/" className="ld-logo"><LogoMark size={24} /><span><Marque /></span></Link>
          <span>{c.pied}</span>
          <span>© {new Date().getFullYear()} DaaraGest</span>
        </div>
      </footer>
    </div>
  );
}
