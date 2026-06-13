// Contact form: lightweight client-side validation + friendly confirmation.
// Note: this is a static demo, so it doesn't actually send anywhere yet —
// wire the form up to your email service or backend to receive submissions.
(function () {
  var form = document.getElementById("contactForm");
  if (!form) return;

  var note = document.getElementById("formNote");

  form.addEventListener("submit", function (e) {
    e.preventDefault();

    var name = form.name.value.trim();
    var email = form.email.value.trim();
    var message = form.message.value.trim();
    var emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

    if (!name || !emailOk || !message) {
      note.textContent = "Please add your name, a valid email, and a short message.";
      note.className = "form-note error";
      return;
    }

    note.textContent =
      "Thanks " + name + "! Your brief is on its way — we'll be in touch within one working day.";
    note.className = "form-note success";
    form.reset();
  });
})();
