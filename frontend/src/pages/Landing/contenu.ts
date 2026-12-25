// Textes de la page d'accueil publique, en français, arabe et anglais. Une idée n'y apparaît qu'une fois :
// les détails par rôle et par module vivent dans l'application, pas ici.
export type Langue = 'fr' | 'ar' | 'en';

// Lien de prise de contact (https://wa.me/221… ou mailto:…). Vide : seul « Se connecter » est proposé.
export const CONTACT_DEMO: string = '';

export interface Contenu {
  nav: { benefices: string; etapes: string; faq: string; langue: string; theme: string };
  connexion: string; tableau: string; demo: string; decouvrir: string;
  hero: { titre: string; texte: string; altBulletin: string; altFamille: string };
  problemes: { titre: string; texte: string; lignes: { avant: string; apres: string }[] };
  benefices: { titre: string; rangs: { titre: string; texte: string; points: string[]; alt: string }[]; aussi: string; modules: string[] };
  etapes: { titre: string; liste: { titre: string; texte: string }[] };
  faq: { titre: string; liste: { q: string; r: string }[] };
  cta: { titre: string; texte: string };
  pied: string;
}

export const CONTENU: Record<Langue, Contenu> = {
  fr: {
    nav: { benefices: 'Avantages', etapes: 'Comment ça marche', faq: 'Questions', langue: 'Langue', theme: 'Changer de thème' },
    connexion: 'Se connecter', tableau: 'Tableau de bord', demo: 'Demander une démo', decouvrir: 'Voir comment ça marche',
    hero: {
      titre: 'Votre école, sans cahiers ni fichiers éparpillés',
      texte: 'Inscriptions, notes, bulletins, absences et paiements au même endroit, en français, en arabe et en anglais. Pour les écoles franco-arabes, bilingues ou classiques du Sénégal.',
      altBulletin: 'Bulletin du premier trimestre avec les matières en français et en arabe, les moyennes et le rang',
      altFamille: 'Espace famille sur un téléphone',
    },
    problemes: {
      titre: 'Ce qui prend du temps dans une école',
      texte: 'Les mêmes informations sont recopiées d\'un cahier à un fichier, puis à un autre. DaaraGest les saisit une fois et les réutilise partout.',
      lignes: [
        { avant: 'Les moyennes se calculent à la main, matière par matière, dans deux langues.', apres: 'Le professeur saisit ses notes. Moyennes, rangs et bulletins PDF sont prêts.' },
        { avant: 'Les impayés se découvrent en fin de trimestre.', apres: 'Chaque paiement donne un reçu numéroté. Les retards s\'affichent par élève.' },
        { avant: 'Les parents n\'ont de nouvelles qu\'à la remise du bulletin.', apres: 'Ils suivent absences, notes et devoirs depuis leur téléphone.' },
        { avant: 'Le dossier d\'un élève est réparti entre plusieurs bureaux.', apres: 'Une seule fiche par élève. Chacun voit ce qui concerne son travail.' },
      ],
    },
    benefices: {
      titre: 'Ce que vous y gagnez',
      rangs: [
        { titre: 'Une caisse claire', texte: 'Le secrétariat enregistre un paiement en quelques secondes, au besoin en scannant la carte de l\'élève.', points: ['Reçus PDF numérotés', 'Liste des retards par élève', 'Export Excel'], alt: 'Page Finances avec les paiements du mois' },
        { titre: 'Des familles informées', texte: 'Le parent se connecte avec son numéro de téléphone et retrouve tous ses enfants inscrits dans l\'école.', points: ['Absences, notes et devoirs', 'Bulletins à télécharger', 'Messages et rendez-vous avec l\'école'], alt: 'Résultats d\'un élève dans l\'espace famille' },
        { titre: 'Une journée d\'école suivie', texte: 'L\'appel se fait par classe et le personnel pointe avec un QR code.', points: ['Présences des élèves et du personnel', 'Justificatifs envoyés par les parents', 'Taux de présence du jour'], alt: 'Tableau de bord de la direction' },
      ],
      aussi: 'Aussi dans DaaraGest',
      modules: ['Emploi du temps', 'Cahier de texte', 'Évaluations', 'Certificats et attestations', 'Cartes scolaires', 'Bibliothèque', 'Activités', 'Calendrier', 'Messagerie interne', 'Rapports'],
    },
    etapes: {
      titre: 'Comment ça marche',
      liste: [
        { titre: 'Configurez votre école', texte: 'Année scolaire, classes, matières et tarifs. Un guide vous montre ce qu\'il reste à faire.' },
        { titre: 'Ajoutez vos élèves', texte: 'Un par un, ou tous à la fois depuis un fichier CSV.' },
        { titre: 'Donnez les accès', texte: 'Chaque membre du personnel reçoit son compte. Les familles reçoivent une fiche avec un QR code.' },
      ],
    },
    faq: {
      titre: 'Questions fréquentes',
      liste: [
        { q: 'Faut-il installer un logiciel ?', r: 'Non. DaaraGest s\'ouvre dans un navigateur, sur ordinateur, tablette ou téléphone. Il faut une connexion internet.' },
        { q: 'Mon école n\'est pas franco-arabe. Est-ce adapté ?', r: 'Oui. Vous choisissez vos filières : française, arabe, anglaise, une seule ou plusieurs.' },
        { q: 'Qui peut voir les données ?', r: 'Chaque personne voit ce que son rôle permet : un professeur ne voit que ses classes, un parent que ses enfants. Une école ne voit jamais les données d\'une autre.' },
        { q: 'Comment me connecter ?', r: 'Tapez le nom de votre école et choisissez-la dans la liste, puis entrez l\'identifiant et le mot de passe remis par l\'établissement. Les parents et les élèves ont leur propre page de connexion.' },
      ],
    },
    cta: { titre: 'Prêt pour le prochain trimestre ?', texte: 'Vos classes, vos notes et vos paiements au même endroit.' },
    pied: 'Gestion scolaire au Sénégal',
  },
  ar: {
    nav: { benefices: 'المزايا', etapes: 'كيف يعمل', faq: 'أسئلة', langue: 'اللغة', theme: 'تغيير المظهر' },
    connexion: 'تسجيل الدخول', tableau: 'لوحة التحكم', demo: 'اطلب عرضًا', decouvrir: 'شاهد كيف يعمل',
    hero: {
      titre: 'مدرستك بلا دفاتر ولا ملفات متفرقة',
      texte: 'التسجيلات والدرجات وكشوف النتائج والغيابات والمدفوعات في مكان واحد، بالعربية والفرنسية والإنجليزية. للمدارس الفرنسية-العربية والثنائية اللغة والعادية في السنغال.',
      altBulletin: 'كشف درجات الفصل الأول بالمواد الفرنسية والعربية مع المعدلات والترتيب',
      altFamille: 'فضاء الأسرة على الهاتف',
    },
    problemes: {
      titre: 'ما الذي يستهلك وقت المدرسة',
      texte: 'تُنقل المعلومات نفسها من دفتر إلى ملف ثم إلى آخر. في دارا جيست تُدخل مرة واحدة وتُستعمل في كل مكان.',
      lignes: [
        { avant: 'تُحسب المعدلات يدويًا، مادةً مادة، وبلغتين.', apres: 'يُدخل الأستاذ الدرجات، فتجهز المعدلات والترتيب وكشوف النتائج بصيغة PDF.' },
        { avant: 'لا تُكتشف المتأخرات إلا في نهاية الفصل.', apres: 'لكل دفعة وصل مرقّم، وتظهر المتأخرات لكل تلميذ.' },
        { avant: 'لا يعرف الأولياء شيئًا قبل تسليم كشف النتائج.', apres: 'يتابعون الغيابات والدرجات والواجبات من هواتفهم.' },
        { avant: 'ملف التلميذ موزّع بين عدة مكاتب.', apres: 'بطاقة واحدة لكل تلميذ، ويرى كل شخص ما يخص عمله.' },
      ],
    },
    benefices: {
      titre: 'ماذا تكسب المدرسة',
      rangs: [
        { titre: 'صندوق واضح', texte: 'تسجّل الأمانة الدفعة في ثوانٍ، ويمكن مسح بطاقة التلميذ عند الحاجة.', points: ['وصولات PDF مرقّمة', 'قائمة المتأخرات لكل تلميذ', 'تصدير إلى Excel'], alt: 'صفحة المالية ومدفوعات الشهر' },
        { titre: 'أسر على اطّلاع', texte: 'يدخل ولي الأمر برقم هاتفه فيجد جميع أبنائه المسجلين في المدرسة.', points: ['الغيابات والدرجات والواجبات', 'كشوف النتائج للتنزيل', 'رسائل ومواعيد مع المدرسة'], alt: 'نتائج تلميذ في فضاء الأسرة' },
        { titre: 'متابعة اليوم الدراسي', texte: 'يُسجَّل الحضور حسب القسم، ويثبت الموظفون حضورهم برمز QR.', points: ['حضور التلاميذ والموظفين', 'مبررات يرسلها الأولياء', 'نسبة الحضور اليومية'], alt: 'لوحة تحكم الإدارة' },
      ],
      aussi: 'وفي دارا جيست أيضًا',
      modules: ['جدول الحصص', 'دفتر النصوص', 'التقييمات', 'الشهادات والإفادات', 'البطاقات المدرسية', 'المكتبة', 'الأنشطة', 'التقويم', 'المراسلة الداخلية', 'التقارير'],
    },
    etapes: {
      titre: 'كيف يعمل',
      liste: [
        { titre: 'جهّز مدرستك', texte: 'السنة الدراسية والأقسام والمواد والرسوم. ويبيّن لك دليل ما تبقّى.' },
        { titre: 'أضف التلاميذ', texte: 'واحدًا واحدًا، أو دفعة واحدة من ملف CSV.' },
        { titre: 'سلّم حسابات الدخول', texte: 'يحصل كل موظف على حسابه، وتتسلّم الأسر بطاقة عليها رمز QR.' },
      ],
    },
    faq: {
      titre: 'أسئلة شائعة',
      liste: [
        { q: 'هل يجب تثبيت برنامج؟', r: 'لا. يُفتح دارا جيست في المتصفح على الحاسوب أو اللوح أو الهاتف، ويلزم اتصال بالإنترنت.' },
        { q: 'مدرستي ليست فرنسية-عربية، فهل يناسبها؟', r: 'نعم. تختار الشعب التي تحتاجها: الفرنسية أو العربية أو الإنجليزية، واحدة أو أكثر.' },
        { q: 'من يمكنه رؤية البيانات؟', r: 'يرى كل شخص ما يسمح به دوره: الأستاذ أقسامه فقط، وولي الأمر أبناءه فقط. ولا ترى مدرسة بيانات مدرسة أخرى أبدًا.' },
        { q: 'كيف أدخل إلى حسابي؟', r: 'اكتب اسم مدرستك واخترها من القائمة، ثم أدخل المعرّف وكلمة المرور اللذين سلّمتهما المؤسسة. وللأولياء والتلاميذ صفحات دخول خاصة بهم.' },
      ],
    },
    cta: { titre: 'هل أنتم مستعدون للفصل القادم؟', texte: 'أقسامكم ودرجاتكم ومدفوعاتكم في مكان واحد.' },
    pied: 'الإدارة المدرسية في السنغال',
  },
  en: {
    nav: { benefices: 'Benefits', etapes: 'How it works', faq: 'Questions', langue: 'Language', theme: 'Change theme' },
    connexion: 'Log in', tableau: 'Dashboard', demo: 'Request a demo', decouvrir: 'See how it works',
    hero: {
      titre: 'Your school, without scattered notebooks and files',
      texte: 'Enrolment, grades, report cards, attendance and payments in one place, in French, Arabic and English. For Franco-Arabic, bilingual and mainstream schools in Senegal.',
      altBulletin: 'First-term report card with French and Arabic subjects, averages and rank',
      altFamille: 'Family space on a phone',
    },
    problemes: {
      titre: 'What takes up a school\'s time',
      texte: 'The same information gets copied from a notebook to a file, then to another. With DaaraGest you enter it once and use it everywhere.',
      lignes: [
        { avant: 'Averages are worked out by hand, subject by subject, in two languages.', apres: 'Teachers enter their grades. Averages, ranks and PDF report cards are ready.' },
        { avant: 'Unpaid fees come to light at the end of term.', apres: 'Every payment gets a numbered receipt. Late payments show for each student.' },
        { avant: 'Parents hear nothing until report card day.', apres: 'They follow attendance, grades and homework on their phone.' },
        { avant: 'A student\'s file is spread across several offices.', apres: 'One record per student. Everyone sees what their job requires.' },
      ],
    },
    benefices: {
      titre: 'What you gain',
      rangs: [
        { titre: 'Clear accounts', texte: 'The office records a payment in seconds, by scanning the student\'s card if needed.', points: ['Numbered PDF receipts', 'Late payments by student', 'Excel export'], alt: 'Finance page with this month\'s payments' },
        { titre: 'Informed families', texte: 'Parents log in with their phone number and find all their children enrolled at the school.', points: ['Attendance, grades and homework', 'Report cards to download', 'Messages and appointments with the school'], alt: 'A student\'s results in the family space' },
        { titre: 'Every school day on record', texte: 'Attendance is taken by class, and staff check in with a QR code.', points: ['Student and staff attendance', 'Absence notes sent by parents', 'Daily attendance rate'], alt: 'Management dashboard' },
      ],
      aussi: 'Also in DaaraGest',
      modules: ['Timetable', 'Lesson log', 'Assessments', 'Certificates', 'Student cards', 'Library', 'Activities', 'Calendar', 'Internal messaging', 'Reports'],
    },
    etapes: {
      titre: 'How it works',
      liste: [
        { titre: 'Set up your school', texte: 'School year, classes, subjects and fees. A guide shows what is left to do.' },
        { titre: 'Add your students', texte: 'One by one, or all at once from a CSV file.' },
        { titre: 'Hand out access', texte: 'Each staff member gets an account. Families get a sheet with a QR code.' },
      ],
    },
    faq: {
      titre: 'Frequently asked questions',
      liste: [
        { q: 'Do I need to install anything?', r: 'No. DaaraGest opens in a browser on a computer, tablet or phone. You need an internet connection.' },
        { q: 'My school is not Franco-Arabic. Will it work?', r: 'Yes. You choose your tracks: French, Arabic or English, one or several.' },
        { q: 'Who can see the data?', r: 'Everyone sees what their role allows: teachers see only their classes, parents only their children. A school never sees another school\'s data.' },
        { q: 'How do I log in?', r: 'Type your school\'s name and pick it from the list, then enter the username and password your school gave you. Parents and students have their own login pages.' },
      ],
    },
    cta: { titre: 'Ready for next term?', texte: 'Your classes, grades and payments in one place.' },
    pied: 'School management in Senegal',
  },
};
