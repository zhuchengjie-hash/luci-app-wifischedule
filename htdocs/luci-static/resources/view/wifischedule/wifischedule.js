// Copyright (c) 2016, prpl Foundation
//
// Permission to use, copy, modify, and/or distribute this software for any purpose with or without
// fee is hereby granted, provided that the above copyright notice and this permission notice appear
// in all copies.
//
// THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE
// INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE
// FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
// LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,
// ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
//
// Author: Nils Koenig <openwrt@newk.it>
// JS version: Ramon van Gorkom 


'use strict';
'require view';
'require form';
'require ui'; /* 自定义 UICheckboxGroup 继承 ui.AbstractElement（须显式 require，否则 ui 未注入） */
'require fs';
'require uci';
'require dom'; /* renderWidget 自绘 checkbox 依赖 E()（LuCI 对 'require dom' 注入 E = dom.create） */

function timeValidator(value, desc) {
	if (value !== null) {
		const matches = value.match(/^(\d\d?):(\d\d?)$/);
		if (matches) {
			const h = parseInt(matches[1], 10);
			const m = parseInt(matches[2], 10);
			if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
				return true;
			}
		}
	}
	return _('The value %s is invalid').format(desc);
}

/* Per-day fixed rule sections: one named entry per weekday (Monday..Sunday),
   each with its own enable/start/stop settings. daysofweek is locked to the
   corresponding day (written in load(), no UI control). */
const DAY_KEYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const DAY_TITLES = {
	'Monday': '周一（Monday）', 'Tuesday': '周二（Tuesday）', 'Wednesday': '周三（Wednesday）',
	'Thursday': '周四（Thursday）', 'Friday': '周五（Friday）', 'Saturday': '周六（Saturday）',
	'Sunday': '周日（Sunday）'
};

return view.extend({
	load: function() {
		return Promise.all([
			L.resolveDefault(fs.stat('/sbin/wifi'), null),
			L.resolveDefault(fs.stat('/usr/bin/wifi_schedule.sh'), null),
			L.resolveDefault(fs.exec_direct('/usr/bin/wifi_schedule.sh', [ 'getmodules' ]), null),
			L.resolveDefault(fs.stat('/usr/bin/iwinfo'), null)
		]).then(function(rv) {
			/* Ensure the 7 fixed per-day entries exist in the uci state so
			   the NamedSection widgets below can be saved directly (uci.set
			   does not create sections; wifi_schedule.sh safely skips entries
			   without starttime/stoptime, so half-configured days are inert).
			   Nothing is persisted unless the user presses Save & Apply. */
			return L.resolveDefault(uci.load('wifi_schedule')).then(function() {
				for (const day of DAY_KEYS) {
					if (uci.get('wifi_schedule', day) == null) {
						uci.add('wifi_schedule', 'entry', day);
						uci.set('wifi_schedule', day, 'daysofweek', day);
					}
				}
				return rv;
			});
		});
	},


	render: function (data) {
		var m, s, o, oUnloadmodules, oModules;

		m = new form.Map('wifi_schedule', _('Wifi Schedule'),_('Defines a schedule when to turn on and off wifi.'));

		s = m.section(form.TypedSection, 'global', _('Manual control'));
		s.optional = false;
		s.rmempty = false;
		s.anonymous = true;

		o = s.option(form.Button, '', _('Activate wifi'));
		o.onclick = function (section, value) {
			fs.exec('/usr/bin/wifi_schedule.sh', ['start', 'manual']);
		}

		o = s.option(form.Button, '', _('Disable wifi gracefully'));
		o.onclick = function (section, value) {
			fs.exec('/usr/bin/wifi_schedule.sh', ['stop', 'manual']);
		}

		o = s.option(form.Button, '', _('Disable wifi forced'));
		o.onclick = function (section, value) {
			fs.exec('/usr/bin/wifi_schedule.sh', ['forcestop', 'manual']);
		}

		s = m.section(form.TypedSection, 'global', _('Global Settings'));
		s.optional = false;
		s.rmempty = false;
		s.anonymous = true;

		o = s.option(form.Flag, 'enabled', _('Enable Wifi Schedule'));
		o.optional = false;
		o.rmempty = false;
		o.validate = function(section_id, value) {
			return value !== '1' || (data[0] && data[1]) ? true : _('Could not find required /usr/bin/wifi_schedule.sh or /sbin/wifi');
		};


		o = s.option(form.Flag, 'logging', _('Enable logging'));
		o.optional = false;
		o.rmempty = false;
		o.default = 0;

		o = s.option(form.Flag, 'unload_modules', _('Unload Modules (experimental; saves more power)'));
		o.optional = false;
		o.rmempty = false;
		o.default = 0;

		o = s.option(form.TextValue, 'modules', 'Modules to unload')
		o.depends('unload_modules', '1');
		o.wrap = 'off';
		o.rows = 10;
		o.cfgvalue = function (section) {
			let mod = uci.get('wifi_schedule', section, 'modules');
			if (!mod) mod = "";
			return mod.replace(/ /g, "\r\n");
		}
		o.write = function (section, value) {
			var valueList = value.replace(/[\r\n]+/g, " ").replace(/\s+$/, '');
			return uci.set('wifi_schedule', section, 'modules', valueList);
		}

		o = s.option(form.DummyValue, 'detectedmodules', _('Modules detected'));
		o.depends('unload_modules', '1');
		o.default = data[2];

		/* ---- per-day fixed rules: Monday..Sunday, one independent rule each ---- */
		for (const day of DAY_KEYS) {
			const sd = m.section(form.NamedSection, day, _(DAY_TITLES[day]),
				_('该天独立的定时开关规则；生效日固定为该天，无需勾选。关闭"启用"即停用该天规则，已填时间会保留。'));
			sd.addremove = false;

			o = sd.option(form.Flag, 'enabled', _('Enable mode'));
			o.rmempty = false;
			o.optional = false;
			o.default = '0';

			o = sd.option(form.Value, 'starttime', _('Start WiFi'));
			o.rmempty = false;
			o.optional = false;
			o.retain = true; /* 停用后保留已填时间，不随 depends 隐藏而清除 */
			o.depends('enabled', '1');
			for (let hour = 0; hour <= 23; hour++) {
				o.value(`${hour.toString().padStart(2, '0')}:00`);
			}
			o.validate = function(section_id, value) {
				return timeValidator(value, _('Start Time'))
			};

			o = sd.option(form.Value, 'stoptime', _('Stop WiFi'));
			o.rmempty = false;
			o.optional = false;
			o.retain = true;
			o.depends('enabled', '1');
			for (let hour = 0; hour <= 24; hour++) {
				o.value(`${hour.toString().padStart(2, '0')}:00`);
			}
			o.validate = function(section_id, value) {
				/* 24:00 = end of day (requires the patched wifi_schedule.sh;
				   it skips the illegal hour-24 cron line and relies on the
				   daily midnight convergence job instead) */
				if (value === '24:00') return true;
				return timeValidator(value, _('Stop Time'))
			};

			o = sd.option(form.Flag, 'forcewifidown', _('Force disabling wifi even if stations associated'));
			o.default = false;
			o.rmempty = false;
			o.retain = true;
			o.depends('enabled', '1');
			o.validate = function(section_id, value) {
				return value !== '0' || data[3] ? true : _("Could not find required program /usr/bin/iwinfo");
			};
		}

		s = m.section(form.TypedSection, 'entry', _('Custom schedule rules'));
		/* exclude the 7 fixed per-day entries; they are managed above.
		   NOTE: do NOT call this.super('cfgsections', ...) here. The LuCI
		   Class super mechanism resolves this instance-level override's
		   super chain to the abstract CBIAbstractSection.cfgsections()
		   placeholder (which raises "Not implemented") instead of the real
		   CBITypedSection.cfgsections(), crashing the page at map.load().
		   Inline the real implementation directly instead. */
		s.cfgsections = function() {
			return this.map.data.sections(this.uciconfig ?? this.map.config, this.sectiontype)
				.map((sec) => sec['.name'])
				.filter((sid) => this.filter(sid) && DAY_KEYS.indexOf(sid) === -1);
		};
		s.addremove = true;

		o = s.option(form.Flag, 'enabled', _('Enable mode'));
		o.rmempty = false;
		o.optional = false;

		/* All 7 days independently selectable in every module.
		   Keys stay English (wifi_schedule.sh maps Mon..Sun for cron),
		   labels are short Chinese so a row of 7 stays compact. */
		const DAY_CHOICES = {
			'Monday': '周一', 'Tuesday': '周二', 'Wednesday': '周三', 'Thursday': '周四',
			'Friday': '周五', 'Saturday': '周六', 'Sunday': '周日'
		};

		/* Flat inline checkbox group (no dropdown to open).
		   Extends ui.AbstractElement (= the UIElement base class) and binds
		   itself to the frame element via dom.bindClassInstance(), exactly
		   like the official ui.Select/ui.Dropdown widgets do. form.js's save
		   chain (formvalue -> getUIElement -> dom.findClassInstance ->
		   getValue) then keeps working untouched: the frame element carries
		   id = cbid so findElement('id', cbid) finds it, and getValue()
		   returns the array of checked days (empty array -> '' -> option
		   removed from uci because rmempty = true, i.e. module inactive).
		   white-space:nowrap keeps all 7 boxes on one line. */
		const UICheckboxGroup = ui.AbstractElement.extend({
			__init__(values, choices, options) {
				this.values = L.toArray(values);
				this.choices = L.isObject(choices) ? choices : {};
				this.options = Object.assign({ id: null, disabled: false }, options);
			},
			render() {
				const frameEl = E('div', {
					'id': this.options.id,
					'class': 'cbi-checkboxgroup',
					'style': 'white-space:nowrap'
				});
				const sep = document.createTextNode(' \xa0 ');
				for (const key of Object.keys(this.choices)) {
					const inputId = this.options.id ? 'widget.%s.%s'.format(this.options.id, key) : null;
					frameEl.appendChild(E('span', { 'class': 'cbi-checkbox' }, [
						E('input', {
							'id': inputId,
							'type': 'checkbox',
							'class': 'cbi-input-checkbox',
							'value': key,
							'checked': (this.values.indexOf(key) > -1) ? '' : null,
							'disabled': this.options.disabled ? '' : null
						}),
						E('label', { 'for': inputId }),
						E('span', {
							'click': function(ev) {
								ev.currentTarget.previousElementSibling.previousElementSibling.click();
							}
						}, [ this.choices[key] ?? key ])
					]));
					frameEl.appendChild(sep.cloneNode());
				}
				return this.bind(frameEl);
			},
			bind(frameEl) {
				this.node = frameEl;
				const cbs = frameEl.querySelectorAll('input[type="checkbox"]');
				for (let i = 0; i < cbs.length; i++) {
					this.setUpdateEvents(cbs[i], 'change', 'click', 'blur');
					this.setChangeEvents(cbs[i], 'change', 'click');
				}
				dom.bindClassInstance(frameEl, this);
				return frameEl;
			},
			getValue() {
				const rv = [];
				const cbs = this.node.querySelectorAll('input[type="checkbox"]');
				for (let i = 0; i < cbs.length; i++)
					if (cbs[i].checked)
						rv.push(cbs[i].value);
				return rv;
			},
			setValue(value) {
				const vals = L.toArray(value);
				const cbs = this.node.querySelectorAll('input[type="checkbox"]');
				for (let i = 0; i < cbs.length; i++)
					cbs[i].checked = (vals.indexOf(cbs[i].value) > -1);
			}
		});

		o = s.option(form.MultiValue, 'daysofweek', _('Day(s) of Week'));
		o.rmempty = true; /* 不勾选任何星期 = 该模块不生效（空值时 uci 删除该选项，脚本端对空值不生成 cron） */
		o.optional = false;
		o.description = _('周一~周日均可独立勾选、任意组合（横向一行排列）；全不勾选则该模块不生效');
		o.renderWidget = function(section_id, option_index, cfgvalue) {
			const widget = new UICheckboxGroup(
				(cfgvalue != null) ? cfgvalue : this.default,
				DAY_CHOICES,
				{
					'id': this.cbid(section_id),
					'disabled': (this.readonly != null) ? this.readonly : this.map.readonly
				}
			);
			return widget.render();
		};
		o.write = function(section_id, value) {
			return this.super('write', [ section_id, L.toArray(value).join(' ') ]);
		};

		o = s.option (form.Value, 'starttime', _('Start WiFi'));
		o.rmempty = false;
		o.optional = false;
		for (let hour = 0; hour <= 23; hour++) {
			o.value(`${hour.toString().padStart(2, '0')}:00`);
		}
		o.validate = function(section_id, value) {
			return timeValidator(value, _('Start Time'))
		};

		o = s.option (form.Value, 'stoptime', _('Stop WiFi'));
		o.rmempty = false;
		o.optional = false;
		for (let hour = 0; hour <= 24; hour++) {
			o.value(`${hour.toString().padStart(2, '0')}:00`);
		}
		o.validate = function(section_id, value) {
			/* 24:00 = end of day (requires the patched wifi_schedule.sh;
			   it skips the illegal hour-24 cron line and relies on the
			   daily midnight convergence job instead) */
			if (value === '24:00') return true;
			return timeValidator(value, _('Stop Time'))
		};

		o = s.option(form.Flag, 'forcewifidown', _('Force disabling wifi even if stations associated'));
		o.default = false;
		o.rmempty = false;
		o.validate = function(section_id, value) {
			return value !== '0' || data[3] ? true : _("Could not find required program /usr/bin/iwinfo");
		};

		return m.render()
	},
	handleSaveApply: function (ev, mode) {
		var Fn = L.bind(function() {
			fs.exec('/usr/bin/wifi_schedule.sh', ['cron']);
			document.removeEventListener('uci-applied',Fn);
		});
		document.addEventListener('uci-applied', Fn);
		this.super('handleSaveApply', [ev, mode]);
	},
});
