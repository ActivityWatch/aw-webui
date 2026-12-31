<template lang="pug">
div
  iframe(:src='src', frameborder='0')
</template>

<script lang="ts">
import moment from 'moment';
import { useActivityStore } from '~/stores/activity';
import { getBasePath } from '~/util/basePath';

export default {
  name: 'aw-custom-watcher',
  props: {
    visname: String,
    title: String,
  },
  computed: {
    src: function () {
      const options = useActivityStore().query_options;
      const start = options.timeperiod.start;
      const [amount, unit] = options.timeperiod.length;
      const end = moment(start)
        .add(amount, unit as moment.unitOfTime.DurationConstructor)
        .toISOString();
      const urlParams = new URLSearchParams({
        hostname: options.host,
        start,
        end,
        title: this.title,
      });
      let _origin = document.location.origin + getBasePath(document.location);
      if (document.location.port == '27180') {
        // NOTE: document.location.origin won't work when running aw-webui in dev mode
        _origin = 'http://localhost:5666';
      }
      return _origin + '/pages/' + this.visname + '/?' + urlParams.toString();
    },
  },
};
</script>
