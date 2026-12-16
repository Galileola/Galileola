// Email texts in the interface languages. Like the interface, et/ru/fi were machine-written:
// have a native speaker review them. {link} and {app} are filled in by render().
const TEXTS = {
  en: {
    verify: ['Confirm your Flirtuoso account',
      'Hi!\n\nOpen this link to confirm your email address and finish creating your Flirtuoso account:\n\n{link}\n\nThe link works for 24 hours. You will be asked for the password you chose.\n\nIf you did not sign up, ignore this email. No account is created without the link.'],
    exists: ['Sign-up attempt with your email',
      'Hi!\n\nSomeone (maybe you) tried to create a Flirtuoso account with this email address, but it already has an account. Nothing was changed.\n\nSign in: {app}\nForgot your password? Choose a new one: {app}#/forgot\n\nIf it was not you, you can ignore this email.'],
    reset: ['Reset your Flirtuoso password',
      'Hi!\n\nOpen this link to choose a new password:\n\n{link}\n\nThe link works for 1 hour and only once. Saving the new password signs you out everywhere else.\n\nIf you did not ask for this, ignore this email. Your password stays the same.'],
    changed: ['Your Flirtuoso password was changed',
      'Hi!\n\nThe password of your Flirtuoso account was just changed, and your other devices were signed out.\n\nIf this was you, there is nothing else to do. If it was not, choose a new password right away: {app}#/forgot'],
  },
  et: {
    verify: ['Kinnita oma Flirtuoso konto',
      'Tere!\n\nAva see link, et kinnitada oma e-posti aadress ja lõpetada Flirtuoso konto loomine:\n\n{link}\n\nLink kehtib 24 tundi. Sinult küsitakse parooli, mille valisid.\n\nKui sa ei registreerunud, jäta see kiri tähelepanuta. Ilma lingita kontot ei looda.'],
    exists: ['Registreerimiskatse sinu e-postiga',
      'Tere!\n\nKeegi (võib-olla sina) proovis selle e-posti aadressiga Flirtuoso kontot luua, kuid sellel aadressil on juba konto. Midagi ei muudetud.\n\nLogi sisse: {app}\nUnustasid parooli? Vali uus: {app}#/forgot\n\nKui see polnud sina, võid selle kirja tähelepanuta jätta.'],
    reset: ['Flirtuoso parooli lähtestamine',
      'Tere!\n\nAva see link, et valida uus parool:\n\n{link}\n\nLink kehtib 1 tunni ja ainult ühe korra. Uue parooli salvestamine logib sind kõigis teistes seadmetes välja.\n\nKui sa seda ei palunud, jäta see kiri tähelepanuta. Sinu parool jääb samaks.'],
    changed: ['Sinu Flirtuoso parool muudeti',
      'Tere!\n\nSinu Flirtuoso konto parool muudeti just ja teised seadmed logiti välja.\n\nKui see olid sina, pole midagi muud vaja teha. Kui mitte, vali kohe uus parool: {app}#/forgot'],
  },
  ru: {
    verify: ['Подтвердите аккаунт Flirtuoso',
      'Здравствуйте!\n\nОткройте эту ссылку, чтобы подтвердить адрес электронной почты и завершить создание аккаунта Flirtuoso:\n\n{link}\n\nСсылка действует 24 часа. Вас попросят ввести пароль, который вы выбрали.\n\nЕсли вы не регистрировались, просто проигнорируйте это письмо. Без ссылки аккаунт не создаётся.'],
    exists: ['Попытка регистрации с вашим адресом',
      'Здравствуйте!\n\nКто-то (возможно, вы) пытался создать аккаунт Flirtuoso с этим адресом электронной почты, но на него уже есть аккаунт. Ничего не изменилось.\n\nВойти: {app}\nЗабыли пароль? Выберите новый: {app}#/forgot\n\nЕсли это были не вы, просто проигнорируйте это письмо.'],
    reset: ['Сброс пароля Flirtuoso',
      'Здравствуйте!\n\nОткройте эту ссылку, чтобы выбрать новый пароль:\n\n{link}\n\nСсылка действует 1 час и только один раз. После сохранения нового пароля вы выйдете из аккаунта на всех других устройствах.\n\nЕсли вы не запрашивали сброс, проигнорируйте это письмо. Ваш пароль останется прежним.'],
    changed: ['Пароль Flirtuoso изменён',
      'Здравствуйте!\n\nПароль вашего аккаунта Flirtuoso только что был изменён, а на других устройствах выполнен выход.\n\nЕсли это были вы, больше ничего делать не нужно. Если нет, сразу выберите новый пароль: {app}#/forgot'],
  },
  fi: {
    verify: ['Vahvista Flirtuoso-tilisi',
      'Hei!\n\nAvaa tämä linkki vahvistaaksesi sähköpostiosoitteesi ja viimeistelläksesi Flirtuoso-tilin luomisen:\n\n{link}\n\nLinkki on voimassa 24 tuntia. Sinulta kysytään valitsemaasi salasanaa.\n\nJos et rekisteröitynyt, voit jättää tämän viestin huomiotta. Tiliä ei luoda ilman linkkiä.'],
    exists: ['Rekisteröitymisyritys sähköpostiosoitteellasi',
      'Hei!\n\nJoku (ehkä sinä) yritti luoda Flirtuoso-tilin tällä sähköpostiosoitteella, mutta osoitteella on jo tili. Mitään ei muutettu.\n\nKirjaudu sisään: {app}\nUnohditko salasanan? Valitse uusi: {app}#/forgot\n\nJos se et ollut sinä, voit jättää tämän viestin huomiotta.'],
    reset: ['Flirtuoso-salasanan vaihtaminen',
      'Hei!\n\nAvaa tämä linkki valitaksesi uuden salasanan:\n\n{link}\n\nLinkki on voimassa tunnin ja toimii vain kerran. Uuden salasanan tallentaminen kirjaa sinut ulos kaikilta muilta laitteilta.\n\nJos et pyytänyt tätä, jätä viesti huomiotta. Salasanasi pysyy ennallaan.'],
    changed: ['Flirtuoso-salasanasi vaihdettiin',
      'Hei!\n\nFlirtuoso-tilisi salasana vaihdettiin juuri, ja muut laitteet kirjattiin ulos.\n\nJos se olit sinä, muuta ei tarvitse tehdä. Jos et, valitse uusi salasana heti: {app}#/forgot'],
  },
};

function render(kind, lang, vars) {
  const texts = Object.hasOwn(TEXTS, lang) ? TEXTS[lang] : TEXTS.en;
  const fill = (s) => s.replace(/\{(link|app)\}/g, (_, k) => vars[k] || '');
  return { subject: fill(texts[kind][0]), text: fill(texts[kind][1]) };
}

module.exports = { TEXTS, render };
