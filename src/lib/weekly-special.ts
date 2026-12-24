/**
 * Seasonal overrides for a specific ISO week's weekly readings across all 8 languages.
 *
 * The planetary transit and house placement still come from the ephemeris via each language's
 * weekly template; this file only swaps the worry (hook / reason / closing advice) and spoken CTA
 * for weeks that call for seasonal framing (e.g. the year-end turn of the calendar).
 */
import type { Sign } from '@/lib/placements';
import type { Language } from '@/services/sheets';
import type { Worry } from '@/lib/weekly-template-pack';

type SignWorries = Record<Sign, Worry>;

interface SpecialWeek {
  cta: Record<Language, string>;
  worries: Record<Language, SignWorries>;
}

const YEAR_END_2026: SpecialWeek = {
  cta: {
    ja: 'カレンダーの年が変わっても、あなたの運気の切り替わりは、太陽星座とは異なる月星座、108の区分、現在の惑星期（ダシャー）で決まります。年間運勢カレンダーの1ページ目「この1年の見取り図」は、プロフィールのリンクから毎日先着10名様まで無料でお試しいただけます。',
    en: 'Even when the calendar year turns, your own shift in timing depends on your Moon sign, not your sun sign, the finer 108 divisions, and the planetary period you are in now. Try the first page of the Annual Fortune Calendar free through the link in the profile, limited to the first 10 people each day.',
    es: 'Aunque cambie el año en el calendario, tu propio cambio de ciclo depende de tu signo lunar, distinto del solar, las 108 divisiones más finas y el periodo planetario que atraviesas ahora. Prueba gratis la primera página del Calendario Anual de la Fortuna en el enlace del perfil, solo para las primeras 10 personas cada día.',
    pt: 'Mesmo quando o ano muda no calendário, a virada do seu ciclo depende do seu signo lunar, diferente do solar, das 108 divisões mais finas e do período planetário que você atravessa agora. Experimente grátis a primeira página do Calendário Anual da Fortuna no link do perfil, para as primeiras 10 pessoas por dia.',
    id: 'Meski tahun di kalender berganti, pergeseran siklus Anda ditentukan oleh zodiak bulan yang berbeda dari zodiak matahari, 108 pembagian lebih rinci, dan periode planet yang sedang Anda jalani. Coba gratis halaman pertama Kalender Peruntungan Tahunan lewat tautan di profil, khusus untuk 10 orang pertama setiap hari.',
    ar: 'حتى مع تغيّر العام في التقويم، فإن تحوّل مرحلتك يتحدد ببرجك القمري المختلف عن الشمسي، والتقسيمات الـ108 الأدق، والفترة الكوكبية التي تمر بها الآن. جرّب الصفحة الأولى من تقويم الحظ السنوي مجانًا عبر الرابط في الملف الشخصي، لأول 10 أشخاص فقط كل يوم.',
    fr: 'Même lorsque l’année change sur le calendrier, votre propre tournant dépend de votre signe lunaire, différent du signe solaire, des 108 divisions plus fines et de la période planétaire que vous traversez. Essayez gratuitement la première page du Calendrier annuel de la destinée via le lien du profil, réservé aux 10 premières personnes chaque jour.',
    de: 'Auch wenn das Kalenderjahr wechselt, hängt dein eigener Wendepunkt von deinem Mondzeichen, anders als dein Sonnenzeichen, den 108 feineren Abschnitten und deiner aktuellen Planetenperiode ab. Teste die erste Seite des Jährlichen Glückskalenders kostenlos über den Link im Profil, nur für die ersten 10 Personen pro Tag.',
  },
  worries: {
    ja: {
      Aries: [
        '誰にも言えない不安を抱えたまま年を越そうとしていませんか？',
        '心の奥に不安を抱えやすい',
        '年末年始は、抱えてきた本音を自分で受け止め直す時期です。',
      ],
      Taurus: [
        '年末年始に家にいても心が休まらないと感じていませんか？',
        '心が落ち着きにくい',
        'この年越しは、自分が本当に安心できる過ごし方を整え直す時期です。',
      ],
      Gemini: [
        '年末年始の予定を断れずに詰め込みすぎていませんか？',
        '予定を抱え込みやすい',
        '年明けに向けて、引き受けることを選び直すのに向いた時期です。',
      ],
      Cancer: [
        '年の瀬になってお金の不安が消えずにいませんか？',
        'お金の不安が消えない',
        '年末年始は、何があれば安心できるのかを落ち着いて見直すのに向いた時期です。',
      ],
      Leo: [
        '家族や身近な人と過ごすと気持ちが揺れやすくなっていませんか？',
        '気持ちが揺れやすい',
        'この年末年始は、身近な人との距離感と心が落ち着く過ごし方を整え直す時期です。',
      ],
      Virgo: [
        '年末の出費や疲れが気づくと重なっていると感じていませんか？',
        '出費や疲れが重なりやすい',
        '年越しの今は、本当に必要なものだけを選び直すのに向いた時期です。',
      ],
      Libra: [
        '今年一年を振り返って自分の価値を低く見積もっていませんか？',
        '自分の価値を低く見てしまう',
        '年末年始は、今年積み上げた力を正しく数え直す時期です。',
      ],
      Scorpio: [
        '来年も今の仕事のままでいいのかと迷っていませんか？',
        '仕事の方向に迷う',
        '年越しの今は、自分が長く続けたい働き方を落ち着いて見直す時期です。',
      ],
      Sagittarius: [
        '今年のうちに手放したいものを抱えたままにしていませんか？',
        '手放したいものを抱えやすい',
        'この年末年始は、抱えている荷物を一つずつ軽くしていく時期です。',
      ],
      Capricorn: [
        '来年に向けて将来のお金が不安で落ち着かずにいませんか？',
        '将来のお金が不安になる',
        '年末年始は、来年の備えを落ち着いて見直すのに向いた時期です。',
      ],
      Aquarius: [
        '来年の仕事や立場について答えが出せずにいませんか？',
        '仕事や立場で迷いやすい',
        'この年越しは、自分が本当に担いたい役割を見つめ直す時期です。',
      ],
      Pisces: [
        '今年の疲れや義務を一人で抱え込んだままにしていませんか？',
        '義務を抱え込んで疲れる',
        '年末年始は、一人で背負わず人に任せられることを選び直す時期です。',
      ],
    },
    en: {
      Aries: [
        'are you carrying an unspoken worry into the new year?',
        'feel an unspoken worry weighing on you',
        'acknowledge what is truly on your heart as the year turns.',
      ],
      Taurus: [
        'do you find it hard to truly relax even at home this holiday week?',
        'find it hard to feel settled at home',
        'reshape a year-end routine that genuinely calms you.',
      ],
      Gemini: [
        'are you overfilling your year-end schedule because you struggle to say no?',
        'take on too many year-end plans',
        'choose carefully what you agree to carry into January.',
      ],
      Cancer: [
        'are money worries lingering as the year comes to a close?',
        'find money worries hard to shake at year-end',
        'calmly review what truly makes you feel secure.',
      ],
      Leo: [
        'do your emotions feel easily stirred around family this holiday week?',
        'feel your emotions stirred around family',
        'protect your peace and set a steady rhythm for the new year.',
      ],
      Virgo: [
        'do year-end expenses and fatigue seem to pile up before you notice?',
        'feel year-end expenses and fatigue piling up',
        'keep only what is truly essential as you enter the new year.',
      ],
      Libra: [
        'looking back on this year, are you underestimating your own worth?',
        'underestimate your own worth looking back on the year',
        'take honest stock of the strengths you built this year.',
      ],
      Scorpio: [
        'are you wondering whether to stay on your current career path next year?',
        'feel unsure about your work direction next year',
        'calmly rethink the way of working you want to sustain.',
      ],
      Sagittarius: [
        'are you still holding on to something you hoped to let go of this year?',
        'struggle to let go before the year ends',
        'lighten what you carry, one step at a time, into the new year.',
      ],
      Capricorn: [
        'are worries about next year’s finances keeping you unsettled?',
        'feel unsettled about next year’s finances',
        'calmly review your plans and reserves for the year ahead.',
      ],
      Aquarius: [
        'are you still searching for clarity on your work and role next year?',
        'feel unsure about your work and standing next year',
        'reflect on the role you truly want to carry forward.',
      ],
      Pisces: [
        'are you carrying this year’s fatigue and duties all by yourself?',
        'feel worn out from carrying every duty alone',
        'decide what you can hand over before the new year begins.',
      ],
    },
    es: {
      Aries: [
        '¿estás cerrando el año con una inquietud que no cuentas a nadie?',
        'cargas una inquietud silenciosa al cerrar el año',
        'escuchar con honestidad lo que llevas dentro antes del año nuevo.',
      ],
      Taurus: [
        '¿te cuesta descansar de verdad incluso en casa en estas fiestas?',
        'te cuesta sentir calma incluso en casa',
        'crear una rutina de fin de año que te devuelva la paz.',
      ],
      Gemini: [
        '¿estás llenando tu agenda de fin de año por no saber decir que no?',
        'te cuesta decir que no a tantos compromisos de fin de año',
        'elegir con calma qué aceptar al comenzar enero.',
      ],
      Cancer: [
        '¿siguen pesando las dudas sobre el dinero al terminar el año?',
        'no logras soltar la preocupación por el dinero al cierre del año',
        'revisar con calma qué te da verdadera tranquilidad.',
      ],
      Leo: [
        '¿sientes que tus emociones se remueven con facilidad en familia estos días?',
        'sientes tus emociones más sensibles con la familia',
        'cuidar tu espacio y tu calma durante el cambio de año.',
      ],
      Virgo: [
        '¿notas que los gastos y el cansancio de fin de año se acumulan sin darte cuenta?',
        'sientes que los gastos y el cansancio se acumulan al final del año',
        'quedarte solo con lo que realmente necesitas para el año nuevo.',
      ],
      Libra: [
        'al mirar atrás este año, ¿estás valorando de menos lo que lograste?',
        'valoras de menos lo que lograste este año',
        'reconocer con justicia las fuerzas que construiste.',
      ],
      Scorpio: [
        '¿dudas sobre si seguir con el mismo rumbo laboral el próximo año?',
        'dudas del rumbo de tu trabajo para el próximo año',
        'replantear con calma la forma de trabajar que deseas sostener.',
      ],
      Sagittarius: [
        '¿sigues cargando algo que querías soltar antes de terminar el año?',
        'sigues cargando algo que deseabas soltar este año',
        'aligerar tus cargas poco a poco al recibir el año nuevo.',
      ],
      Capricorn: [
        '¿te intranquiliza pensar en el dinero de cara al próximo año?',
        'te inquieta el futuro económico para el año que viene',
        'revisar con serenidad tus reservas y planes para el nuevo año.',
      ],
      Aquarius: [
        '¿aún no encuentras claridad sobre tu trabajo y tu papel el próximo año?',
        'te cuesta definir tu trabajo y tu lugar para el próximo año',
        'mirar con calma qué papel quieres asumir en adelante.',
      ],
      Pisces: [
        '¿sigues cargando en solitario el cansancio y las obligaciones de este año?',
        'cargas a solas el cansancio y los deberes del año',
        'decidir qué responsabilidades puedes delegar al empezar el año.',
      ],
    },
    pt: {
      Aries: [
        'você está virando o ano guardando uma preocupação que não conta a ninguém?',
        'você guarda uma preocupação silenciosa na virada do ano',
        'acolher com sinceridade o que está no fundo do seu coração.',
      ],
      Taurus: [
        'está difícil descansar de verdade mesmo em casa neste fim de ano?',
        'está difícil sentir paz mesmo em casa neste fim de ano',
        'reorganizar uma rotina de virada de ano que realmente acalme você.',
      ],
      Gemini: [
        'você lotou a agenda de fim de ano por não conseguir dizer não?',
        'você aceitou compromissos demais neste fim de ano',
        'escolher melhor o que levar na agenda ao entrar em janeiro.',
      ],
      Cancer: [
        'a preocupação com dinheiro continua pesando no fechamento do ano?',
        'a preocupação com dinheiro não dá trégua no fim do ano',
        'rever com calma o que realmente traz segurança para você.',
      ],
      Leo: [
        'passar as festas com a família tem deixado suas emoções mais mexidas?',
        'suas emoções ficam mais mexidas com pessoas próximas',
        'cuidar do seu equilíbrio e do seu espaço nesta virada de ano.',
      ],
      Virgo: [
        'os gastos e o cansaço de fim de ano parecem se acumular sem você notar?',
        'os gastos e o cansaço estão pesando neste fim de ano',
        'ficar apenas com o que realmente importa para o novo ano.',
      ],
      Libra: [
        'olhando para o ano que termina, você está subestimando o próprio valor?',
        'você subestima o que construiu ao longo deste ano',
        'reconhecer com justiça a força que você desenvolveu este ano.',
      ],
      Scorpio: [
        'você está em dúvida se continua no mesmo rumo profissional no ano que vem?',
        'você duvida do rumo do seu trabalho no próximo ano',
        'repensar com calma o ritmo de trabalho que deseja manter.',
      ],
      Sagittarius: [
        'você ainda carrega algo que queria deixar para trás ainda este ano?',
        'você ainda segura o que gostaria de soltar antes da virada',
        'aliviar esse peso aos poucos na entrada do novo ano.',
      ],
      Capricorn: [
        'pensar nas finanças do próximo ano tem tirado a sua tranquilidade?',
        'o dinheiro do próximo ano tem deixado você inquieto',
        'revisar com calma suas reservas e planos para o ano que vem.',
      ],
      Aquarius: [
        'ainda falta clareza sobre o seu trabalho e papel no próximo ano?',
        'você ainda busca clareza sobre seu papel profissional no novo ano',
        'olhar com sinceridade para o papel que quer assumir adiante.',
      ],
      Pisces: [
        'você está carregando o cansaço e as obrigações deste ano tudo sozinho?',
        'você carrega sozinho as obrigações e o cansaço do ano',
        'escolher o que pode dividir com outras pessoas no novo ano.',
      ],
    },
    id: {
      Aries: [
        'apakah Anda membawa kekhawatiran yang tak terucap menuju tahun baru?',
        'menyimpan kekhawatiran yang sulit diceritakan di penghujung tahun',
        'menerima isi hati Anda sendiri dengan jujur saat berganti tahun.',
      ],
      Taurus: [
        'apakah Anda tetap sulit merasa tenang meski di rumah pada libur akhir tahun ini?',
        'merasa sulit tenang meski berada di rumah',
        'menata kembali cara beristirahat yang benar-benar menenangkan di akhir tahun.',
      ],
      Gemini: [
        'apakah jadwal akhir tahun Anda terlalu padat karena sulit menolak?',
        'sulit menolak dan menumpuk terlalu banyak agenda akhir tahun',
        'memilih ulang komitmen yang ingin Anda bawa ke bulan Januari.',
      ],
      Cancer: [
        'apakah kekhawatiran soal uang masih terasa di penghujung tahun ini?',
        'masih merasa cemas soal keuangan di akhir tahun',
        'meninjau ulang dengan tenang apa yang benar-benar membuat Anda merasa aman.',
      ],
      Leo: [
        'apakah perasaan Anda mudah goyah saat berkumpul dengan keluarga di akhir tahun?',
        'merasa emosi mudah naik turun bersama orang terdekat',
        'menjaga ketenangan hati dan jarak yang sehat selama pergantian tahun.',
      ],
      Virgo: [
        'apakah pengeluaran dan rasa lelah akhir tahun terasa menumpuk tanpa disadari?',
        'merasa pengeluaran dan lelah akhir tahun kian menumpuk',
        'memilih kembali hanya hal-hal yang sungguh Anda perlukan untuk tahun baru.',
      ],
      Libra: [
        'saat menengok setahun terakhir, apakah Anda meremehkan nilai diri sendiri?',
        'meremehkan kemampuan diri saat mengevaluasi tahun ini',
        'menghitung ulang dengan jujur pencapaian yang telah Anda bangun tahun ini.',
      ],
      Scorpio: [
        'apakah Anda ragu apakah pekerjaan sekarang masih tepat untuk tahun depan?',
        'ragu akan arah pekerjaan untuk tahun depan',
        'meninjau ulang dengan tenang cara kerja yang ingin Anda jalani jangka panjang.',
      ],
      Sagittarius: [
        'apakah Anda masih menahan sesuatu yang ingin dilepaskan sebelum tahun berakhir?',
        'masih menahan beban yang ingin dilepaskan tahun ini',
        'meringankan beban satu per satu saat memasuki tahun baru.',
      ],
      Capricorn: [
        'apakah kekhawatiran tentang keuangan tahun depan membuat hati tidak tenang?',
        'merasa gelisah memikirkan keuangan tahun depan',
        'meninjau ulang persiapan dan cadangan Anda dengan tenang untuk tahun mendatang.',
      ],
      Aquarius: [
        'apakah Anda belum menemukan jawaban soal pekerjaan dan peran Anda tahun depan?',
        'masih bimbang soal pekerjaan dan posisi Anda tahun depan',
        'merenungkan peran apa yang sungguh ingin Anda emban ke depan.',
      ],
      Pisces: [
        'apakah Anda masih memikul lelah dan kewajiban tahun ini seorang diri?',
        'kelelahan karena memikul semua kewajiban sendirian sepanjang tahun',
        'memilih tugas yang bisa Anda bagikan kepada orang lain di tahun baru.',
      ],
    },
    ar: {
      Aries: [
        'هل تستعد لدخول العام الجديد وأنت تحمل قلقًا لا تبوح به لأحد؟',
        'تحمل في داخلك قلقًا لا تبوح به مع نهاية العام',
        'الاستماع بصدق لما في أعماقك عند مطلع العام.',
      ],
      Taurus: [
        'هل تشعر بصعوبة في الراحة حتى داخل بيتك في نهاية هذا العام؟',
        'تجد صعوبة في الشعور بالسكينة حتى في بيتك',
        'إعادة ترتيب طقوس نهاية العام بما يمنحك طمأنينة حقيقية.',
      ],
      Gemini: [
        'هل ازدحم جدول نهاية العام لديك لأنك تجد صعوبة في قول لا؟',
        'تثقل جدول نهاية العام بالتزامات كثيرة',
        'إعادة اختيار ما توافق على تحمّله مع بداية العام الجديد.',
      ],
      Cancer: [
        'هل لا يزال قلق المال يرافقك مع اقتراب نهاية العام؟',
        'تشعر بأن قلق المال لا يفارقك في نهاية العام',
        'مراجعة ما يمنحك الأمان الحقيقي بهدوء قبل العام الجديد.',
      ],
      Leo: [
        'هل تتقلب مشاعرك بسهولة عند الاجتماع مع العائلة في هذه الأيام؟',
        'تشعر بتقلب المشاعر مع المقربين في نهاية العام',
        'الحفاظ على هدوء قلبك وتوازنك خلال أيام الانتقال للعام الجديد.',
      ],
      Virgo: [
        'هل تشعر بأن مصاريف نهاية العام وإرهاقه يتراكمان دون أن تنتبه؟',
        'تلاحظ تراكم المصاريف والتعب مع ختام العام',
        'الاحتفاظ بما تحتاجه فعلًا فقط عند دخول العام الجديد.',
      ],
      Libra: [
        'عندما تتأمل هذا العام، هل تقلل من تقدير قيمتك وما أنجزته؟',
        'تقلل من تقدير قدراتك عند مراجعة هذا العام',
        'إعادة تقدير القوة والخبرة التي بنيتها خلال هذا العام بإنصاف.',
      ],
      Scorpio: [
        'هل تتساءل إن كان عملك الحالي هو الطريق المناسب للعام القادم؟',
        'تشعر بالحيرة بشأن مسار عملك في العام القادم',
        'مراجعة أسلوب العمل الذي ترغب في الاستمرار فيه بهدوء.',
      ],
      Sagittarius: [
        'هل ما زلت تتمسك بأمر تمنيت أن تتخلى عنه قبل نهاية العام؟',
        'ما زلت تحمل ما أردت التخلي عنه هذا العام',
        'تخفيف ما تحمله خطوة بعد خطوة مع بداية العام الجديد.',
      ],
      Capricorn: [
        'هل يقلقك التفكير في الوضع المالي للعام القادم؟',
        'تشعر بعدم الاستقرار تجاه المال في العام القادم',
        'مراجعة خططك واحتياطاتك المالية للعام الجديد بهدوء.',
      ],
      Aquarius: [
        'هل ما زلت تبحث عن وضوح بشأن عملك ودورك في العام القادم؟',
        'تجد صعوبة في حسم دورك المهني للعام القادم',
        'التأمل في الدور الذي تريد حقًا أن تتحمله في المرحلة المقبلة.',
      ],
      Pisces: [
        'هل ما زلت تحمل تعب هذا العام وواجباته وحدك دون مساعدة؟',
        'تشعر بالإرهاق من حمل الواجبات وحدك طوال العام',
        'تحديد ما يمكنك مشاركته مع الآخرين مع بداية العام الجديد.',
      ],
    },
    fr: {
      Aries: [
        'abordez-vous la nouvelle année avec une inquiétude que vous ne partagez pas ?',
        'gardez une inquiétude silencieuse à l’approche du nouvel an',
        'accueillir sincèrement ce qui pèse sur votre cœur en cette fin d’année.',
      ],
      Taurus: [
        'avez-vous du mal à vous apaiser même chez vous en cette fin d’année ?',
        'avez du mal à trouver le calme même chez vous',
        'retrouver un rythme de fin d’année qui vous rassure vraiment.',
      ],
      Gemini: [
        'surchargez-vous votre fin d’année faute de savoir dire non ?',
        'acceptez trop d’engagements en cette fin d’année',
        'choisir plus librement ce que vous emportez en janvier.',
      ],
      Cancer: [
        'les soucis d’argent restent-ils présents alors que l’année s’achève ?',
        'peinez à chasser vos soucis d’argent en cette fin d’année',
        'revoir calmement ce qui vous apporte une vraie sécurité.',
      ],
      Leo: [
        'vos émotions vacillent-elles plus vite en famille durant les fêtes ?',
        'sentez vos émotions osciller auprès de vos proches',
        'préserver votre calme et votre juste distance pour le passage à la nouvelle année.',
      ],
      Virgo: [
        'les dépenses et la fatigue de fin d’année s’accumulent-elles sans bruit ?',
        'sentez les dépenses et la fatigue s’accumuler en fin d’année',
        'ne garder que l’essentiel pour entrer dans la nouvelle année.',
      ],
      Libra: [
        'en regardant cette année écoulée, sous-estimez-vous votre propre valeur ?',
        'sous-estimez ce que vous avez bâti cette année',
        'reconnaître avec justesse les forces que vous avez développées.',
      ],
      Scorpio: [
        'vous demandez-vous si votre travail actuel vous convient encore l’an prochain ?',
        'hésitez sur votre direction professionnelle pour l’an prochain',
        'repenser calmement la manière de travailler que vous voulez garder.',
      ],
      Sagittarius: [
        'portez-vous encore ce que vous vouliez lâcher avant la fin de l’année ?',
        'peinez à lâcher ce que vous vouliez quitter cette année',
        'alléger vos charges une à une au seuil de la nouvelle année.',
      ],
      Capricorn: [
        'l’argent de l’année prochaine vous empêche-t-il de finir l’année sereinement ?',
        'sentez l’inquiétude financière peser pour l’an prochain',
        'revoir calmement vos réserves et vos repères pour l’année à venir.',
      ],
      Aquarius: [
        'cherchez-vous encore de la clarté sur votre travail et votre rôle l’an prochain ?',
        'manquez de clarté sur votre rôle professionnel l’an prochain',
        'observer quel rôle vous souhaitez réellement porter par la suite.',
      ],
      Pisces: [
        'portez-vous encore seul la fatigue et les devoirs de cette année ?',
        'vous épuisez à porter seul toutes les obligations de l’année',
        'choisir ce que vous pouvez confier à d’autres pour la nouvelle année.',
      ],
    },
    de: {
      Aries: [
        'nimmst du eine unausgesprochene Sorge mit ins neue Jahr?',
        'eine unausgesprochene Sorge mit ins neue Jahr nimmst',
        'dir zum Jahreswechsel ehrlich einzugestehen, was dich bewegt.',
      ],
      Taurus: [
        'fällt es dir selbst zu Hause schwer, über die Feiertage richtig zur Ruhe zu kommen?',
        'selbst zu Hause kaum zur Ruhe kommst',
        'dir zum Jahreswechsel einen Ablauf zu schaffen, der dich wirklich beruhigt.',
      ],
      Gemini: [
        'packst du dir das Jahresende zu voll, weil du schwer Nein sagen kannst?',
        'dir zum Jahresende zu viel vornimmst',
        'bewusster zu wählen, was du mit in den Januar nimmst.',
      ],
      Cancer: [
        'lassen dich Geldsorgen auch zum Jahresende nicht richtig los?',
        'Geldsorgen zum Jahresende nicht abschütteln kannst',
        'in Ruhe zu prüfen, was dir wirklich Sicherheit gibt.',
      ],
      Leo: [
        'geraten deine Gefühle rund um die Familie zum Jahresende schneller ins Wanken?',
        'deine Gefühle im Kreis der Familie stärker schwanken',
        'zum Jahreswechsel deinen inneren Halt und gesunden Abstand zu schützen.',
      ],
      Virgo: [
        'häufen sich Ausgaben und Müdigkeit zum Jahresende fast unbemerkt an?',
        'Ausgaben und Erschöpfung zum Jahresende spürst',
        'für das neue Jahr nur das wirklich Wesentliche zu behalten.',
      ],
      Libra: [
        'unterschätzt du im Rückblick auf dieses Jahr deinen eigenen Wert?',
        'im Rückblick auf das Jahr deinen eigenen Wert unterschätzt',
        'ehrlich zu würdigen, welche Stärken du dieses Jahr aufgebaut hast.',
      ],
      Scorpio: [
        'fragst du dich, ob dein aktueller Beruf auch im nächsten Jahr noch passt?',
        'an deiner beruflichen Richtung für das nächste Jahr zweifelst',
        'in Ruhe zu überdenken, wie du langfristig arbeiten möchtest.',
      ],
      Sagittarius: [
        'hältst du noch etwas fest, das du eigentlich schon dieses Jahr loslassen wolltest?',
        'noch festhältst, was du dieses Jahr loslassen wolltest',
        'deinen Ballast zum Jahreswechsel Schritt für Schritt leichter zu machen.',
      ],
      Capricorn: [
        'bereitet dir der Gedanke an die Finanzen im nächsten Jahr Unruhe?',
        'dich wegen der Finanzen im nächsten Jahr unruhig fühlst',
        'deine Rücklagen und Pläne für das kommende Jahr ruhig durchzugehen.',
      ],
      Aquarius: [
        'fehlt dir für Beruf und Rolle im nächsten Jahr noch eine klare Antwort?',
        'dir bei deiner beruflichen Rolle im nächsten Jahr unsicher bist',
        'genau hinzuschauen, welche Aufgabe du künftig wirklich tragen willst.',
      ],
      Pisces: [
        'trägst du die Müdigkeit und Pflichten dieses Jahres noch ganz allein?',
        'alle Pflichten dieses Jahres allein schulterst',
        'zum Jahreswechsel zu entscheiden, was du an andere abgeben kannst.',
      ],
    },
  },
};

const SPECIAL_WEEKS: Record<string, SpecialWeek> = {
  '2026-W53': YEAR_END_2026,
};

export function specialWeeklyWorry(language: Language, weekId: string | undefined, moon: Sign): Worry | undefined {
  if (!weekId) return undefined;
  return SPECIAL_WEEKS[weekId]?.worries[language]?.[moon];
}

export function specialWeeklyCta(language: Language, weekId: string | undefined): string | undefined {
  if (!weekId) return undefined;
  return SPECIAL_WEEKS[weekId]?.cta[language];
}
