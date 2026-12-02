(function () {
      "use strict";

      var STORAGE_KEY = "daymark-tasks-v1";
      var DEFAULT_MINUTES = 25;
      var tasks = [];
      var filter = "all";
      var selectedTaskId = null;
      var tickHandle = null;
      var storageAvailable = true;
      var listElement = document.getElementById("task-list");
      var formElement = document.getElementById("task-form");
      var inputElement = document.getElementById("task-input");
      var durationElement = document.getElementById("duration-input");
      var focusTaskElement = document.getElementById("focus-task");
      var focusHintElement = document.getElementById("focus-hint");
      var clockElement = document.getElementById("clock");
      var toggleElement = document.getElementById("timer-toggle");
      var captionElement = document.getElementById("timer-caption");
      var progressElement = document.getElementById("progress-fill");
      var progressTrack = document.querySelector(".progress-track");
      var timerDialog = document.getElementById("timer-dialog");
      var timerQuestion = document.getElementById("timer-question");
      var timerExtension = document.getElementById("timer-extension");
      var timerDialogTask = document.getElementById("timer-dialog-task");
      var extraTimeInput = document.getElementById("extra-time-input");
      var pendingCompletionId = null;
      var celebrationTimeout = null;
      var audioContext = null;

      function prepareAudio() {
        var AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextConstructor) return;
        if (!audioContext) audioContext = new AudioContextConstructor();
        if (audioContext.state === "suspended") audioContext.resume();
      }

      function playTimerAlert() {
        var AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextConstructor) return;
        if (!audioContext) audioContext = new AudioContextConstructor();
        if (audioContext.state === "suspended") audioContext.resume();

        var now = audioContext.currentTime;
        [660, 880, 660].forEach(function (frequency, index) {
          var start = now + index * 0.24;
          var oscillator = audioContext.createOscillator();
          var gain = audioContext.createGain();
          oscillator.type = "sine";
          oscillator.frequency.setValueAtTime(frequency, start);
          gain.gain.setValueAtTime(0.0001, start);
          gain.gain.exponentialRampToValueAtTime(0.16, start + 0.025);
          gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.18);
          oscillator.connect(gain);
          gain.connect(audioContext.destination);
          oscillator.start(start);
          oscillator.stop(start + 0.19);
        });
      }

      function getRemaining(task) {
        if (task.running && task.endsAt) {
          return Math.max(0, Math.ceil((task.endsAt - Date.now()) / 1000));
        }
        return Math.max(0, task.remainingSeconds);
      }

      function saveTasks() {
        if (!storageAvailable) return;
        try {
          window.localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
        } catch (error) {
          storageAvailable = false;
          document.getElementById("storage-message").textContent = "Could not save tasks in this browser. Your changes may not remain after closing this page.";
        }
      }

      function loadTasks() {
        try {
          var stored = window.localStorage.getItem(STORAGE_KEY);
          if (!stored) return [];
          var parsed = JSON.parse(stored);
          if (!Array.isArray(parsed)) throw new Error("Saved task data is invalid.");
          var restored = parsed.filter(function (task) {
            return task && typeof task.id === "string" && typeof task.title === "string";
          }).map(function (task) {
            var minutes = Number(task.minutes);
            var remaining = Number(task.remainingSeconds);
            return {
              id: task.id,
              title: task.title.slice(0, 160),
              minutes: Number.isFinite(minutes) ? Math.min(240, Math.max(1, minutes)) : DEFAULT_MINUTES,
              remainingSeconds: Number.isFinite(remaining) ? Math.max(0, remaining) : DEFAULT_MINUTES * 60,
              endsAt: Number.isFinite(Number(task.endsAt)) ? Number(task.endsAt) : null,
              running: task.running === true,
              completed: task.completed === true
            };
          });
          var runningTasks = restored.filter(function (task) { return task.running && !task.completed; });
          if (runningTasks.length > 1) {
            runningTasks.slice(1).forEach(function (task) {
              task.remainingSeconds = getRemaining(task);
              task.running = false;
              task.endsAt = null;
            });
          }
          return restored;
        } catch (error) {
          document.getElementById("storage-message").textContent = "Saved task data could not be read. Add a task to start a fresh list.";
          return [];
        }
      }

      function formatTime(seconds) {
        var safeSeconds = Math.max(0, seconds);
        var minutes = Math.floor(safeSeconds / 60);
        var remainder = safeSeconds % 60;
        return String(minutes).padStart(2, "0") + ":" + String(remainder).padStart(2, "0");
      }

      function activeTask() {
        return tasks.find(function (task) { return task.running && !task.completed; }) || null;
      }

      function focusedTask() {
        return tasks.find(function (task) { return task.id === selectedTaskId && !task.completed; }) || null;
      }

      function renderTimer() {
        var selected = focusedTask();
        if (!selected) {
          focusTaskElement.textContent = "Pick a task to begin";
          focusHintElement.textContent = "Your next small step starts here.";
          clockElement.textContent = formatTime(DEFAULT_MINUTES * 60);
          clockElement.setAttribute("aria-label", "25 minutes remaining");
          toggleElement.textContent = "Start focus";
          toggleElement.disabled = true;
          captionElement.textContent = tasks.length ? "Select a task's timer to focus on it" : "Choose a task to start its timer";
          progressElement.style.width = "0%";
          progressTrack.setAttribute("aria-valuenow", "0");
          return;
        }

        var remaining = getRemaining(selected);
        var total = selected.minutes * 60;
        var percent = Math.min(100, Math.max(0, ((total - remaining) / total) * 100));
        focusTaskElement.textContent = selected.title;
        focusHintElement.textContent = selected.running ? "Stay with this one thing." : "Ready when you are.";
        clockElement.textContent = formatTime(remaining);
        clockElement.setAttribute("aria-label", Math.floor(remaining / 60) + " minutes " + (remaining % 60) + " seconds remaining");
        toggleElement.textContent = selected.running ? "Pause focus" : remaining === 0 ? "Start again" : "Resume focus";
        toggleElement.disabled = false;
        captionElement.textContent = selected.running ? "One thing at a time. You've got this." : "Timer paused";
        progressElement.style.width = percent + "%";
        progressTrack.setAttribute("aria-valuenow", String(Math.round(percent)));
      }

      function renderList() {
        listElement.replaceChildren();
        var visibleTasks = tasks.filter(function (task) {
          if (filter === "active") return !task.completed;
          if (filter === "completed") return task.completed;
          return true;
        });

        if (visibleTasks.length === 0) {
          var empty = document.createElement("div");
          empty.className = "empty-state";
          var icon = document.createElement("div");
          icon.className = "empty-icon";
          icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M7 4h10a2 2 0 0 1 2 2v14l-7-4-7 4V6a2 2 0 0 1 2-2Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="m9 10 2 2 4-4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
          var message = document.createElement("p");
          message.textContent = filter === "completed" ? "No completed tasks yet" : filter === "active" ? "You're all caught up" : "A clear mind starts with a clear list";
          var detail = document.createElement("p");
          detail.className = "empty-detail";
          detail.textContent = filter === "all" ? "Add a task above to get started." : "Try another filter or add a new task.";
          empty.append(icon, message, detail);
          listElement.appendChild(empty);
        } else {
          var fragment = document.createDocumentFragment();
          visibleTasks.forEach(function (task) {
            var row = document.createElement("article");
            row.className = "task-row" + (task.completed ? " is-complete" : "") + (task.running ? " is-running" : "");

            var check = document.createElement("button");
            check.type = "button";
            check.className = "check-button";
            check.setAttribute("aria-label", task.completed ? "Mark " + task.title + " as not done" : "Complete " + task.title);
            check.innerHTML = '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m3.5 8 3 3 6-6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
            check.addEventListener("click", function () { toggleComplete(task.id); });

            var main = document.createElement("div");
            main.className = "task-main";
            var title = document.createElement("p");
            title.className = "task-title";
            title.textContent = task.title;
            var meta = document.createElement("div");
            meta.className = "task-meta";
            var duration = document.createElement("span");
            duration.textContent = task.minutes + " min focus";
            meta.appendChild(duration);
            if (task.running) {
              var dot = document.createElement("span");
              dot.className = "dot";
              var running = document.createElement("span");
              running.textContent = "Timer running";
              meta.append(dot, running);
            }
            main.append(title, meta);

            var actions = document.createElement("div");
            actions.className = "task-actions";
            var timer = document.createElement("button");
            timer.type = "button";
            timer.className = "task-timer";
            timer.textContent = task.running ? formatTime(getRemaining(task)) : formatTime(task.remainingSeconds);
            timer.setAttribute("aria-label", (task.running ? "Pause" : "Start") + " timer for " + task.title);
            timer.addEventListener("click", function () { selectTask(task.id); });
            actions.appendChild(timer);

            var remove = document.createElement("button");
            remove.type = "button";
            remove.className = "icon-button";
            remove.setAttribute("aria-label", "Delete " + task.title);
            remove.innerHTML = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
            remove.addEventListener("click", function () { deleteTask(task.id); });
            actions.appendChild(remove);

            row.append(check, main, actions);
            fragment.appendChild(row);
          });
          listElement.appendChild(fragment);
        }

        var remaining = tasks.filter(function (task) { return !task.completed; }).length;
        var completed = tasks.length - remaining;
        document.getElementById("task-count").textContent = tasks.length ? "(" + tasks.length + ")" : "";
        document.getElementById("task-summary").textContent = tasks.length
          ? remaining + " left · " + completed + " done"
          : "Nothing on your list yet";
        var clearButton = document.getElementById("clear-completed");
        clearButton.disabled = completed === 0;
        renderTimer();
      }

      function stopTick() {
        if (tickHandle !== null) {
          window.clearInterval(tickHandle);
          tickHandle = null;
        }
      }

      function showTimerPrompt(task) {
        pendingCompletionId = task.id;
        timerDialogTask.textContent = "“" + task.title + "”";
        timerQuestion.hidden = false;
        timerExtension.hidden = true;
        playTimerAlert();
        timerDialog.showModal();
      }

      function finishTask() {
        var task = tasks.find(function (item) { return item.id === pendingCompletionId; });
        if (!task) return;
        task.completed = true;
        task.running = false;
        task.endsAt = null;
        task.remainingSeconds = 0;
        if (selectedTaskId === task.id) selectedTaskId = null;
        pendingCompletionId = null;
        saveTasks();
        renderList();
        timerDialog.close();
        celebrate();
      }

      function celebrate() {
        var celebration = document.getElementById("celebration");
        var flowerRain = document.getElementById("flower-rain");
        var flowers = ["✿", "❀", "✽", "❁"];
        flowerRain.replaceChildren();
        for (var index = 0; index < 24; index += 1) {
          var flower = document.createElement("span");
          flower.className = "falling-flower";
          flower.textContent = flowers[index % flowers.length];
          flower.style.left = (Math.random() * 100) + "%";
          flower.style.animationDelay = (Math.random() * 2.5) + "s";
          flower.style.animationDuration = (3.5 + Math.random() * 2.5) + "s";
          flowerRain.appendChild(flower);
        }
        celebration.hidden = false;
        if (celebrationTimeout !== null) window.clearTimeout(celebrationTimeout);
        celebrationTimeout = window.setTimeout(dismissCelebration, 7000);
      }

      function dismissCelebration() {
        document.getElementById("celebration").hidden = true;
        if (celebrationTimeout !== null) {
          window.clearTimeout(celebrationTimeout);
          celebrationTimeout = null;
        }
      }

      function startTick() {
        stopTick();
        tickHandle = window.setInterval(function () {
          var running = activeTask();
          if (!running) {
            stopTick();
            return;
          }
          var remaining = getRemaining(running);
          clockElement.textContent = formatTime(remaining);
          clockElement.setAttribute("aria-label", Math.floor(remaining / 60) + " minutes " + (remaining % 60) + " seconds remaining");
          var timerButton = listElement.querySelector(".task-row.is-running .task-timer");
          if (timerButton) timerButton.textContent = formatTime(remaining);
          var percent = Math.min(100, Math.max(0, ((running.minutes * 60 - remaining) / (running.minutes * 60)) * 100));
          progressElement.style.width = percent + "%";
          progressTrack.setAttribute("aria-valuenow", String(Math.round(percent)));
          if (remaining <= 0) {
            running.remainingSeconds = 0;
            running.running = false;
            running.endsAt = null;
            stopTick();
            saveTasks();
            renderList();
            captionElement.textContent = "Focus session complete. Take a short break.";
            showTimerPrompt(running);
          }
        }, 1000);
      }

      function selectTask(id) {
        var chosen = tasks.find(function (task) { return task.id === id; });
        if (!chosen || chosen.completed) return;
        prepareAudio();
        tasks.forEach(function (task) {
          if (task.running) {
            task.remainingSeconds = getRemaining(task);
            task.running = false;
            task.endsAt = null;
          }
        });
        selectedTaskId = chosen.id;
        if (chosen.remainingSeconds <= 0) chosen.remainingSeconds = chosen.minutes * 60;
        chosen.running = true;
        chosen.endsAt = Date.now() + chosen.remainingSeconds * 1000;
        saveTasks();
        renderList();
        startTick();
      }

      function toggleComplete(id) {
        var task = tasks.find(function (item) { return item.id === id; });
        if (!task) return;
        task.completed = !task.completed;
        if (task.completed && selectedTaskId === task.id) selectedTaskId = null;
        if (task.completed && task.running) {
          task.remainingSeconds = getRemaining(task);
          task.running = false;
          task.endsAt = null;
          stopTick();
        }
        saveTasks();
        renderList();
      }

      function deleteTask(id) {
        var task = tasks.find(function (item) { return item.id === id; });
        if (!task) return;
        if (task.running) stopTick();
        if (selectedTaskId === task.id) selectedTaskId = null;
        tasks = tasks.filter(function (item) { return item.id !== id; });
        saveTasks();
        renderList();
      }

      formElement.addEventListener("submit", function (event) {
        event.preventDefault();
        var title = inputElement.value.trim();
        var minutes = Number(durationElement.value);
        if (!title) {
          inputElement.focus();
          return;
        }
        if (!Number.isInteger(minutes) || minutes < 1 || minutes > 240) {
          durationElement.setCustomValidity("Choose between 1 and 240 minutes.");
          durationElement.reportValidity();
          durationElement.focus();
          return;
        }
        durationElement.setCustomValidity("");
        tasks.unshift({
          id: window.crypto && window.crypto.randomUUID ? window.crypto.randomUUID() : String(Date.now()) + "-" + Math.random().toString(36).slice(2),
          title: title,
          minutes: minutes,
          remainingSeconds: minutes * 60,
          endsAt: null,
          running: false,
          completed: false
        });
        saveTasks();
        renderList();
        inputElement.value = "";
        inputElement.focus();
      });

      durationElement.addEventListener("input", function () {
        durationElement.setCustomValidity("");
      });

      toggleElement.addEventListener("click", function () {
        var selected = focusedTask();
        if (!selected) return;
        if (selected.running) {
          selected.remainingSeconds = getRemaining(selected);
          selected.running = false;
          selected.endsAt = null;
          stopTick();
        } else {
          prepareAudio();
          if (selected.remainingSeconds <= 0) selected.remainingSeconds = selected.minutes * 60;
          tasks.forEach(function (task) {
            if (task.running) {
              task.remainingSeconds = getRemaining(task);
              task.running = false;
              task.endsAt = null;
            }
          });
          selected.running = true;
          selected.endsAt = Date.now() + selected.remainingSeconds * 1000;
        }
        saveTasks();
        renderList();
        if (selected.running) startTick();
      });

      document.getElementById("timer-reset").addEventListener("click", function () {
        var selected = focusedTask();
        if (!selected) return;
        selected.running = false;
        selected.endsAt = null;
        selected.remainingSeconds = selected.minutes * 60;
        stopTick();
        saveTasks();
        renderList();
      });

      document.querySelectorAll(".filter-button").forEach(function (button) {
        button.addEventListener("click", function () {
          filter = button.dataset.filter;
          document.querySelectorAll(".filter-button").forEach(function (item) {
            item.setAttribute("aria-pressed", String(item === button));
          });
          renderList();
        });
      });

      document.getElementById("clear-completed").addEventListener("click", function () {
        tasks = tasks.filter(function (task) { return !task.completed; });
        saveTasks();
        renderList();
      });

      document.getElementById("task-finished").addEventListener("click", finishTask);

      document.getElementById("task-not-finished").addEventListener("click", function () {
        timerQuestion.hidden = true;
        timerExtension.hidden = false;
        extraTimeInput.value = "5";
        extraTimeInput.focus();
      });

      document.getElementById("back-to-question").addEventListener("click", function () {
        timerExtension.hidden = true;
        timerQuestion.hidden = false;
        document.getElementById("task-not-finished").focus();
      });

      document.getElementById("add-extra-time").addEventListener("click", function () {
        var minutes = Number(extraTimeInput.value);
        if (!Number.isInteger(minutes) || minutes < 1 || minutes > 240) {
          extraTimeInput.setCustomValidity("Choose between 1 and 240 minutes.");
          extraTimeInput.reportValidity();
          extraTimeInput.focus();
          return;
        }
        extraTimeInput.setCustomValidity("");
        var task = tasks.find(function (item) { return item.id === pendingCompletionId; });
        if (!task) {
          timerDialog.close();
          pendingCompletionId = null;
          return;
        }
        prepareAudio();
        task.remainingSeconds = minutes * 60;
        task.running = true;
        task.endsAt = Date.now() + task.remainingSeconds * 1000;
        selectedTaskId = task.id;
        pendingCompletionId = null;
        saveTasks();
        timerDialog.close();
        renderList();
        startTick();
      });

      extraTimeInput.addEventListener("input", function () {
        extraTimeInput.setCustomValidity("");
      });

      document.getElementById("dismiss-celebration").addEventListener("click", dismissCelebration);

      tasks = loadTasks();
      var restoredRunningTask = activeTask();
      if (restoredRunningTask) selectedTaskId = restoredRunningTask.id;
      renderList();
      if (activeTask()) startTick();
    }());
